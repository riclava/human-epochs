CREATE TABLE users (
  id uuid PRIMARY KEY,
  email text NOT NULL UNIQUE CHECK (email = lower(email)),
  display_name text NOT NULL,
  password_hash text NOT NULL,
  memory_revision integer NOT NULL DEFAULT 0,
  review_reminders_enabled boolean NOT NULL DEFAULT true,
  memory_suggestions_enabled boolean NOT NULL DEFAULT false,
  -- Set once the user opened a link sent to this address.
  email_verified_at timestamptz
);

CREATE TABLE sessions (
  token_hash text PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at timestamptz NOT NULL
);

CREATE TABLE agent_settings (
  singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
  revision integer NOT NULL CHECK (revision > 0),
  settings jsonb NOT NULL CHECK (jsonb_typeof(settings) = 'object'),
  connection jsonb CHECK (jsonb_typeof(connection) = 'object')
);

-- Every command a user sent, whatever object it changed. Commands of one user run one at a time. A command ID that
-- comes again with the same content answers with what it produced then; with other content it is refused. Receipts
-- outlive the objects they changed, so a late replay after a delete is still recognised.
CREATE TABLE command_receipts (
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  command_id uuid NOT NULL,
  object_type text NOT NULL CHECK (object_type IN ('conversation', 'material', 'memory', 'goal', 'review', 'project')),
  -- The object the command acted on, when it names one.
  object_id uuid,
  fingerprint text NOT NULL CHECK (length(fingerprint) = 64),
  -- A published review question that a replay must return.
  result jsonb CHECK (result IS NULL OR jsonb_typeof(result) = 'object'),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (user_id, command_id)
);

CREATE INDEX command_receipts_by_object ON command_receipts (user_id, object_type, object_id);

-- A root is a project. The descendants under it are folders owned by the same user.
CREATE TABLE project_locations (
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  id uuid NOT NULL,
  parent_id uuid,
  name text NOT NULL CHECK (length(name) BETWEEN 1 AND 80),
  PRIMARY KEY (user_id, id),
  FOREIGN KEY (user_id, parent_id) REFERENCES project_locations(user_id, id),
  CHECK (parent_id IS NULL OR parent_id <> id)
);

CREATE INDEX project_locations_by_parent ON project_locations (user_id, parent_id);

CREATE TABLE conversations (
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  id uuid NOT NULL,
  title text NOT NULL CHECK (length(title) BETWEEN 1 AND 80),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  -- The learning goal this conversation belongs to. Reviews and discussions in it follow the same goal.
  goal_id uuid,
  location_id uuid,
  -- A pinned conversation stays at the top of the sidebar. An archived one leaves the sidebar until the
  -- user writes in it again; it cannot be pinned at the same time.
  pinned_at timestamptz,
  archived_at timestamptz,
  -- Turns published after this moment are unread. Null until the user has read anything here.
  read_at timestamptz,
  PRIMARY KEY (user_id, id),
  FOREIGN KEY (user_id, location_id) REFERENCES project_locations(user_id, id),
  CHECK (pinned_at IS NULL OR archived_at IS NULL)
);

CREATE INDEX conversations_by_recent ON conversations (user_id, updated_at DESC, id);
CREATE INDEX conversations_by_location ON conversations (user_id, location_id, updated_at DESC, id)
  WHERE location_id IS NOT NULL;

-- A deleted conversation keeps only its ID, so a late send or review command from another device cannot recreate it.
CREATE TABLE deleted_conversations (
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  id uuid NOT NULL,
  deleted_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (user_id, id)
);

CREATE TABLE conversation_turns (
  position bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  conversation_id uuid NOT NULL,
  request_id uuid NOT NULL,
  message_text text,
  practice_choice_text text,
  received_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  time_zone text NOT NULL DEFAULT 'UTC',
  review_schedule_targets jsonb NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(review_schedule_targets) = 'array'),
  reply_blocks jsonb CHECK (jsonb_typeof(reply_blocks) = 'array' AND jsonb_array_length(reply_blocks) > 0),
  question_blocks jsonb CHECK (jsonb_typeof(question_blocks) = 'array' AND jsonb_array_length(question_blocks) > 0),
  status text NOT NULL CHECK (status IN ('pending', 'retryable', 'failed', 'stopped', 'complete')),
  attempt integer NOT NULL DEFAULT 1 CHECK (attempt > 0),
  lease_until timestamptz,
  material_selection jsonb,
  material_context jsonb,
  explanation_source text CHECK (explanation_source IN ('model', 'course', 'excerpt')),
  review_invitation_id uuid,
  kind text NOT NULL DEFAULT 'user' CHECK (kind IN ('user', 'review_question')),
  -- When the reply or review question appeared, which decides whether the conversation has something unread.
  published_at timestamptz,
  UNIQUE (user_id, request_id),
  FOREIGN KEY (user_id, conversation_id) REFERENCES conversations(user_id, id) ON DELETE CASCADE,
  CHECK ((status = 'pending') = (lease_until IS NOT NULL)),
  CHECK ((status = 'complete') = (published_at IS NOT NULL)),
  CHECK ((material_selection IS NULL) = (material_context IS NULL)),
  CHECK (practice_choice_text IS NULL OR (practice_choice_text ~ '^[1-6](,[1-6]){0,5}$' AND review_invitation_id IS NOT NULL)),
  CHECK (
    (kind = 'user' AND message_text IS NOT NULL AND question_blocks IS NULL
      AND ((status = 'complete') = (reply_blocks IS NOT NULL)))
    OR
    (kind = 'review_question' AND message_text IS NULL AND reply_blocks IS NULL
      AND question_blocks IS NOT NULL AND review_invitation_id IS NOT NULL AND status = 'complete'
      AND material_context IS NULL AND explanation_source IS NULL)
  )
);

CREATE UNIQUE INDEX conversation_one_open_turn ON conversation_turns (user_id, conversation_id)
  WHERE status IN ('pending', 'retryable');
CREATE INDEX conversation_by_position ON conversation_turns (user_id, conversation_id, position);
CREATE INDEX conversation_discussion_history ON conversation_turns (user_id, (material_context->>'discussionId'), position)
  WHERE material_context IS NOT NULL;

-- A source the user attached, stored once and owned by the user. Turns that read it keep only its ID, name, length
-- and opening. Deleting a material clears its text and keeps the row so replays can be recognized.
CREATE TABLE materials (
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  id uuid NOT NULL,
  label text NOT NULL,
  text text CHECK (length(text) BETWEEN 1 AND 500000),
  length integer NOT NULL CHECK (length BETWEEN 0 AND 500000),
  fingerprint text CHECK (length(fingerprint) = 64),
  -- A material read from a web page keeps where it came from and when.
  source_url text CHECK (length(source_url) <= 2000 AND source_url ~ '^https?://'),
  fetched_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  deleted_at timestamptz,
  PRIMARY KEY (user_id, id),
  CHECK ((deleted_at IS NULL) = (text IS NOT NULL) AND (text IS NULL) = (fingerprint IS NULL)),
  CHECK ((source_url IS NULL) = (fetched_at IS NULL) AND (deleted_at IS NULL OR source_url IS NULL))
);

CREATE UNIQUE INDEX materials_by_content ON materials (user_id, fingerprint) WHERE deleted_at IS NULL;

CREATE TABLE review_invitations (
  user_id uuid NOT NULL,
  id uuid NOT NULL,
  origin_request_id uuid NOT NULL,
  due_at timestamptz NOT NULL,
  schedule_revision integer NOT NULL DEFAULT 0 CHECK (schedule_revision >= 0),
  proposal jsonb NOT NULL,
  question_request_id uuid,
  hint_claimed_at timestamptz CHECK (hint_claimed_at IS NULL OR question_request_id IS NOT NULL),
  scheduled boolean NOT NULL DEFAULT true,
  manual boolean NOT NULL DEFAULT false,
  cancelled boolean NOT NULL DEFAULT false,
  -- When a push reminder was sent for it, so each review is announced once.
  notified_at timestamptz,
  PRIMARY KEY (user_id, id),
  FOREIGN KEY (user_id, id) REFERENCES conversation_turns(user_id, request_id) ON DELETE CASCADE,
  FOREIGN KEY (user_id, origin_request_id) REFERENCES conversation_turns(user_id, request_id) ON DELETE CASCADE
);

CREATE UNIQUE INDEX one_pending_review_per_topic ON review_invitations (user_id, origin_request_id)
  WHERE scheduled AND question_request_id IS NULL AND NOT cancelled;

-- A change from a published reply runs once per block. Its previous schedule and reminder state support undo.
CREATE TABLE review_reschedules (
  user_id uuid NOT NULL,
  block_id uuid NOT NULL,
  request_id uuid NOT NULL,
  review_invitation_id uuid NOT NULL,
  before_at timestamptz NOT NULL,
  due_at timestamptz NOT NULL,
  before_notified_at timestamptz,
  schedule_revision integer NOT NULL CHECK (schedule_revision >= 0),
  undone_at timestamptz,
  PRIMARY KEY (user_id, block_id),
  FOREIGN KEY (user_id, request_id) REFERENCES conversation_turns(user_id, request_id) ON DELETE CASCADE,
  FOREIGN KEY (user_id, review_invitation_id) REFERENCES review_invitations(user_id, id) ON DELETE CASCADE
);

CREATE INDEX review_reschedules_by_request ON review_reschedules (user_id, request_id);
CREATE INDEX review_reschedules_by_invitation ON review_reschedules (user_id, review_invitation_id);

-- One row per answered review question: how well the user recalled it, and why the model judged so.
CREATE TABLE review_attempts (
  user_id uuid NOT NULL,
  request_id uuid NOT NULL,
  review_invitation_id uuid NOT NULL,
  outcome text NOT NULL CHECK (outcome IN ('recalled', 'partial', 'forgotten')),
  note text NOT NULL CHECK (length(note) BETWEEN 1 AND 200),
  answered_at timestamptz NOT NULL,
  PRIMARY KEY (user_id, request_id),
  FOREIGN KEY (user_id, request_id) REFERENCES conversation_turns(user_id, request_id) ON DELETE CASCADE,
  FOREIGN KEY (user_id, review_invitation_id) REFERENCES review_invitations(user_id, id) ON DELETE CASCADE
);

CREATE INDEX review_attempts_by_invitation ON review_attempts (user_id, review_invitation_id);

-- Discussions the user no longer wants reviewed. New proposals from them are not scheduled.
CREATE TABLE review_topic_stops (
  user_id uuid NOT NULL,
  origin_request_id uuid NOT NULL,
  PRIMARY KEY (user_id, origin_request_id),
  FOREIGN KEY (user_id, origin_request_id) REFERENCES conversation_turns(user_id, request_id) ON DELETE CASCADE
);

CREATE TABLE personal_memories (
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  id uuid NOT NULL,
  revision integer NOT NULL DEFAULT 1 CHECK (revision > 0),
  kind text NOT NULL CHECK (kind IN ('statement', 'inference', 'wish')),
  body text,
  topic text NOT NULL DEFAULT '',
  authorized_for_tutoring boolean NOT NULL,
  expires_at timestamptz,
  source_request_id uuid,
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (user_id, id),
  FOREIGN KEY (user_id, source_request_id) REFERENCES conversation_turns(user_id, request_id)
);

CREATE TABLE personal_memory_extractions (
  user_id uuid NOT NULL,
  source_request_id uuid NOT NULL,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'complete', 'failed', 'cancelled')),
  attempt integer NOT NULL DEFAULT 0,
  memory_revision integer,
  lease_until timestamptz,
  PRIMARY KEY (user_id, source_request_id),
  FOREIGN KEY (user_id, source_request_id) REFERENCES conversation_turns(user_id, request_id) ON DELETE CASCADE
);

CREATE INDEX pending_personal_memory_extractions ON personal_memory_extractions (lease_until)
  WHERE status = 'pending';

-- Decided candidates keep only the fingerprint, so a rebuilt extraction cannot propose them again.
CREATE TABLE personal_memory_candidates (
  user_id uuid NOT NULL,
  id uuid NOT NULL,
  source_request_id uuid NOT NULL,
  fingerprint text NOT NULL CHECK (length(fingerprint) = 64),
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'accepted', 'rejected', 'dismissed')),
  kind text CHECK (kind IN ('statement', 'inference', 'wish')),
  body text,
  quote text,
  reason text,
  topic text,
  suggested_for_tutoring boolean,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (user_id, id),
  UNIQUE (user_id, fingerprint),
  FOREIGN KEY (user_id, source_request_id) REFERENCES conversation_turns(user_id, request_id) ON DELETE CASCADE,
  CHECK ((status = 'pending') = (body IS NOT NULL)),
  CHECK (num_nulls(kind, body, quote, reason, topic, suggested_for_tutoring) IN (0, 6))
);

CREATE TABLE conversation_memory_sources (
  user_id uuid NOT NULL,
  request_id uuid NOT NULL,
  memory_id uuid NOT NULL,
  PRIMARY KEY (user_id, request_id, memory_id),
  FOREIGN KEY (user_id, request_id) REFERENCES conversation_turns(user_id, request_id) ON DELETE CASCADE,
  FOREIGN KEY (user_id, memory_id) REFERENCES personal_memories(user_id, id) ON DELETE CASCADE
);

CREATE INDEX conversation_memory_by_source ON conversation_memory_sources (user_id, memory_id);

CREATE TABLE conversation_summaries (
  user_id uuid NOT NULL,
  boundary_request_id uuid NOT NULL,
  memory_revision integer NOT NULL,
  source_request_ids uuid[] NOT NULL CHECK (cardinality(source_request_ids) > 0),
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'complete', 'failed')),
  attempt integer NOT NULL DEFAULT 0,
  lease_until timestamptz,
  summary jsonb,
  PRIMARY KEY (user_id, boundary_request_id, memory_revision),
  FOREIGN KEY (user_id, boundary_request_id) REFERENCES conversation_turns(user_id, request_id) ON DELETE CASCADE,
  CHECK ((status = 'complete') = (summary IS NOT NULL))
);

CREATE INDEX pending_conversation_summaries ON conversation_summaries (lease_until)
  WHERE status = 'pending';

-- Things the user wants to learn over time. A goal created from an Agent proposal keeps the proposal's block, so one
-- proposal makes at most one goal.
CREATE TABLE learning_goals (
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  id uuid NOT NULL,
  revision integer NOT NULL DEFAULT 1 CHECK (revision > 0),
  title text NOT NULL CHECK (length(title) BETWEEN 1 AND 40),
  motivation text NOT NULL DEFAULT '' CHECK (length(motivation) <= 200),
  progress text NOT NULL DEFAULT '' CHECK (length(progress) <= 200),
  status text NOT NULL CHECK (status IN ('active', 'paused', 'done')),
  proposal_request_id uuid,
  proposal_block_id uuid,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (user_id, id),
  CHECK ((proposal_request_id IS NULL) = (proposal_block_id IS NULL))
);

-- Deleting a goal clears the conversations that belonged to it first, so this never blocks a deletion that is meant.
ALTER TABLE conversations ADD FOREIGN KEY (user_id, goal_id) REFERENCES learning_goals(user_id, id);
CREATE INDEX conversations_by_goal ON conversations (user_id, goal_id) WHERE goal_id IS NOT NULL;

CREATE UNIQUE INDEX learning_goals_by_proposal ON learning_goals (user_id, proposal_block_id) WHERE proposal_block_id IS NOT NULL;

-- Single-use links sent by email. Only a digest of the token is stored. A verification link names the address it
-- verifies, so it stops working if the address changes.
CREATE TABLE email_tokens (
  token_hash text PRIMARY KEY CHECK (length(token_hash) = 64),
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  purpose text NOT NULL CHECK (purpose IN ('verify_email', 'reset_password')),
  email text NOT NULL,
  expires_at timestamptz NOT NULL,
  used_at timestamptz
);

CREATE INDEX email_tokens_by_user ON email_tokens (user_id, purpose);

-- A browser on one device that asked to be told when a review is due. It belongs to the session that subscribed, so
-- signing out, a password reset or deleting the account removes it.
CREATE TABLE push_subscriptions (
  endpoint text PRIMARY KEY CHECK (length(endpoint) <= 1000),
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  session_token_hash text NOT NULL REFERENCES sessions(token_hash) ON DELETE CASCADE,
  p256dh text NOT NULL CHECK (length(p256dh) BETWEEN 80 AND 100),
  auth text NOT NULL CHECK (length(auth) BETWEEN 16 AND 32),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);

CREATE INDEX push_subscriptions_by_user ON push_subscriptions (user_id);

CREATE INDEX review_invitations_to_announce ON review_invitations (due_at)
  WHERE scheduled AND notified_at IS NULL AND question_request_id IS NULL AND NOT cancelled;
