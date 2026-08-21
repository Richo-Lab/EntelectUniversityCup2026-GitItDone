//* Main file to run
const fh = require("./fileHandler");

async function Main(){
    let data = await fh.readJson("test.json");
    console.log(data);

    fh.writeJson(data);
};

Main()