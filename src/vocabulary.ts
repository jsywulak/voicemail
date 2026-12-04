// The office's vocabulary list (src/vocabulary.txt), bundled into the Worker as text.
import raw from "./vocabulary.txt";

/** The terms in vocabulary.txt, without comments or blank lines. */
export function parseVocabulary(text: string): string[] {
  return text
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line && !line.startsWith("#"));
}

export const VOCABULARY = parseVocabulary(raw);
