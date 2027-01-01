import { queryMeetings } from './meeting-query';

// Only clone the projected records. Database documents and live actions stay
// on the main thread. Positions identify the exact source even if another
// database contains a row with the same ID.
self.onmessage = ({ data }: MessageEvent<Parameters<typeof queryMeetings>>) => {
  const groups = queryMeetings(...data);
  const indices = new Map(data[0].map((row, index) => [row, index]));

  self.postMessage(groups.map(({ rows, ...group }) => ({ ...group, indices: rows.map((row) => indices.get(row)) })));
};
