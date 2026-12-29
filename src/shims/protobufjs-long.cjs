'use strict';

// protobufjs >= 7.5.9 looks up its optional `long` package with a plain require that bundlers
// follow. Resolve it to nothing so 64-bit fields keep decoding to numbers in the browser, as they
// did while that lookup went through the inquire shim.
module.exports = null;
