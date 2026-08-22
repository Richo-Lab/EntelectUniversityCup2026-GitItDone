const fs = require('fs');

/**
 * Thin wrapper around disk reads so every other module goes through
 * one place to load JSON. Keeps config loaders testable/mockable.
 */
async function readJson(filePath) {
  const raw = fs.readFileSync(filePath, 'utf-8');
  return JSON.parse(raw);
}

module.exports = { readJson };
