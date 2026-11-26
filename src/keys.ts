const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export const isValidId = (id: string) => UUID.test(id);

export const audioKey = (id: string) => `audio/${id}.wav`;
export const transcriptKey = (id: string) => `transcripts/${id}.txt`;
export const summaryKey = (id: string) => `summaries/${id}.json`;
export const allKeys = (id: string) => [audioKey(id), transcriptKey(id), summaryKey(id)];
