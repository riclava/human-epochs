import type { ActivityCommand, ActivityList } from './activity.js'
import type { ConversationCommand, ConversationList } from './conversation.js'
import type { DelegationCommand, DelegationView } from './delegation.js'
import type { LearningRecord, ReviewCommand } from './learning.js'
import type { LearningGoalCommand, LearningGoalList } from './learning-goal.js'
import type { MaterialCommand, MaterialLibrary } from './material.js'
import type { PersonalMemoryCommand, PersonalMemorySnapshot } from './personal-memory.js'

// The things a user keeps. Each kind is read as one view and changed only by commands that carry a stable ID, so a
// retried command acts once and every device reads the same result.
export const objectTypes = ['conversation', 'material', 'memory', 'goal', 'review', 'delegation', 'activity'] as const
export type ObjectType = typeof objectTypes[number]

// Under /api, `GET <path>` reads the view and `POST <path>/commands` runs a command.
export const objectPaths: Record<ObjectType, string> = {
  conversation: '/conversations',
  material: '/materials',
  memory: '/personal-memories',
  goal: '/learning-goals',
  review: '/reviews',
  delegation: '/delegations',
  activity: '/activities',
}

export interface ObjectViews {
  conversation: ConversationList
  material: MaterialLibrary
  memory: PersonalMemorySnapshot
  goal: LearningGoalList
  review: LearningRecord
  delegation: DelegationView
  activity: ActivityList
}

export interface ObjectCommands {
  conversation: ConversationCommand
  material: MaterialCommand
  memory: PersonalMemoryCommand
  goal: LearningGoalCommand
  review: ReviewCommand
  delegation: DelegationCommand
  activity: ActivityCommand
}

// What a command produced besides the changed view. A replay answers with the same result.
export interface ObjectResults {
  conversation: null
  material: null
  memory: null
  goal: null
  // Accepting publishes the question under this request ID; a reschedule names the proposal it carried out.
  review: { questionRequestId: string } | { proposalBlockId: string } | null
  delegation: null
  // A claimed hint, or the activity a discussion started.
  activity: { hintText: string } | { activityId: string }
}

export interface CommandResponse<T extends ObjectType> {
  view: ObjectViews[T]
  result: ObjectResults[T]
}

// Why a command was not carried out. `reused` means its command ID was already used for other content; `invalid`
// means it did not match the contract.
export interface CommandRefusal {
  reason: string
  message: string
}

// Everything the user keeps, read in one snapshot for the library.
export type Library = ObjectViews
