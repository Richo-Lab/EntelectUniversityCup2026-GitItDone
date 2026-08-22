//* File to handle read and write json
const fs = require('fs').promises;
const path = require("path");

// Read Json from a file (filename) in the current directory
async function readJson(fileName = "resources.json") {
    const fileLocation = path.join(__dirname, fileName)
    const data = await fs.readFile(fileLocation, 'utf8');

    return JSON.parse(data);
}

// Write Json to a file called output.json in the current directory
async function writeJson(data) {
    const fileLocation = path.join(__dirname, "output.json");
    const json = JSON.stringify(data, null, 4);
    
    await fs.writeFile(fileLocation, json, "utf8");
}

module.exports = {readJson, writeJson }