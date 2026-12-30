/** Put on the element whose width counts. It must get that width from outside, not from the names in it. */
export const pathContainer = '[container:path/inline-size]';

// In a narrow path the names need the room, first that of the words and then that of the marks.
// These are the widths of the desktop app.
export const wordInPath = '[@container_path_(max-width:479px)]:hidden';
export const markInPath = '[@container_path_(max-width:319px)]:hidden';
