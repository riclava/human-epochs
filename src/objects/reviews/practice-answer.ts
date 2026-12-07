import type { PracticeQuestion } from "../../contracts/conversation.js";
import type { ReviewOutcomeResult } from "./proposal.js";

export function readChoiceAnswer(question: PracticeQuestion, text: string) {
  if (!("options" in question) || !/^[1-6](,[1-6]){0,5}$/u.test(text)) return;
  const choices = text.split(",").map(Number);
  if ((question.type !== "multiple_choice" && choices.length !== 1)
    || new Set(choices).size !== choices.length || choices.some(choice => choice > question.options.length)) return;
  return { choices, text: choices.map(choice => question.options[choice - 1]).join("、") };
}

export function choiceOutcome(selected: number[], correct: number[], hintUsed: boolean): ReviewOutcomeResult {
  const hits = selected.filter(choice => correct.includes(choice)).length;
  if (hits === correct.length && hits === selected.length) return hintUsed ? "partial" : "recalled";
  return hits > 0 ? "partial" : "forgotten";
}
