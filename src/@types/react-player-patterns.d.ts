// ReactPlayer 2 ships its provider predicates as CommonJS without declarations.
declare module 'react-player/lib/patterns.js' {
  export const canPlay: Record<string, (url: string) => boolean>;
  const patterns: { canPlay: typeof canPlay };

  export default patterns;
}
