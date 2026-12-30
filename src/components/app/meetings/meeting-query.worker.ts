import { queryMeetings } from './meeting-query';

// Only clone the projected records. Database documents and live actions stay
// on the main thread, and the result carries row IDs instead of a second copy.
self.onmessage = ({ data }: MessageEvent<Parameters<typeof queryMeetings>>) => {
  const groups = queryMeetings(...data);

  self.postMessage(groups.map(({ rows, ...group }) => ({ ...group, ids: rows.map((row) => row.rowId) })));
};
