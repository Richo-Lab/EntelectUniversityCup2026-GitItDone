//* Main file to run
const fh = require("./fileHandler");

async function Main(){
    let data = await fh.readJson();
    console.log(data);

    fh.writeJson(data);
};


function mainRun(){

}


Main()