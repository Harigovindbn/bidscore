'use strict';
const crypto = require('crypto');
const fs = require('fs');
// sha256 of a text file with CRLF normalised to LF, so a Windows checkout hashes the same.
function hashFile(p) {
  return crypto.createHash('sha256').update(fs.readFileSync(p, 'utf8').replace(/\r\n/g, '\n'), 'utf8').digest('hex');
}
module.exports = { hashFile };
