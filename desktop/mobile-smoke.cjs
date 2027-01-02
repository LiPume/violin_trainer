"use strict";
// Run against an isolated, local copy of the Pages bundle. No user account or real mic.
const assert = require("node:assert/strict");
const { chromium } = require("playwright-core");
const { resolve } = require("node:path");
const { readFile } = require("node:fs/promises");
const server = require("node:http").createServer(async (req,res) => {
  const url = new URL(req.url,"http://localhost");
  const file = url.pathname === "/" ? "index.html" : url.pathname.slice(1);
  if (!/^(?:(?:icons|vendor)\/)?[a-zA-Z0-9_.-]+\.(?:html|js|json|webmanifest|png|css)$/.test(file)) return res.writeHead(404).end();
  const ext = file.split(".").pop();
  try {
    const body=await readFile(resolve(__dirname,file));
    res.setHeader("Content-Type",({html:"text/html",js:"text/javascript",css:"text/css",png:"image/png"})[ext]||"application/json");
    res.end(body);
  } catch { res.writeHead(404).end(); }
});
async function run() {
  const browser = await chromium.launch({channel:"chrome",headless:true});
  try {
    const ctx=await browser.newContext({isMobile:true,hasTouch:true,userAgent:"Mozilla/5.0 (Linux; Android 14) Chrome/131.0.0.0 Mobile Safari/537.36"});
    const page=await ctx.newPage();
    const errors=[];
    page.on("pageerror",e=>errors.push(e.message));
    page.setDefaultTimeout(7000);
    const origin="http://127.0.0.1:"+server.address().port;
    await ctx.route("**/*",route=>route.request().url().startsWith(origin+"/")?route.continue():route.abort());
    await page.addInitScript(()=>{
      navigator.mediaDevices.getUserMedia=()=>Promise.reject(new Error("No test microphone"));
    });
    for (const [width,height] of [[320,640],[360,740],[393,851],[430,932]]) {
      await page.setViewportSize({width,height});
      await page.goto(origin+"/");
      if (width===320) {
        await page.tap("#gateSkipBtn");
        await page.waitForFunction(()=>navigator.serviceWorker.controller!==null);
      }
      for(const name of ["tuner","metro","scales","library","calendar"]){
        await page.tap('.mtab[data-view="'+name+'"]');
        const bounds = await page.evaluate(()=>({
          width:document.documentElement.scrollWidth,
          active:document.querySelector(".mtab.active").dataset.view,
          dial:document.querySelector("#dialShell").offsetHeight,
          metro:document.querySelector("#metroPanel").offsetHeight,
          bar:document.querySelector("#mobileTabBar").getBoundingClientRect().top,
          strings:document.querySelector("#tunerModes").getBoundingClientRect().bottom
        }));
        console.log(width,name,bounds);
        assert.equal(bounds.active,name);
        assert(bounds.width<=width+1,"page overflow on "+name);
        if(name==="tuner"){
          assert(bounds.dial>260 && !bounds.metro && bounds.strings<=bounds.bar);
          await page.tap('[data-mode="69"]');
          await page.tap("#dialTolBtn");
          await page.fill("#phoneA4","443");
          await page.locator("#phoneA4").blur();
          assert.equal(await page.inputValue("#globalA4"),"443");
          await page.tap("#tunerBpmBadge");
          assert(await page.isVisible("#metroPanel"));
        }
        if(name==="metro")assert(bounds.metro>0&&!bounds.dial);
      }
    }
    await ctx.unrouteAll({behavior:"wait"});
    await ctx.setOffline(true);
    await page.goto(origin+"/index.html");
    await page.waitForSelector("#dialShell");
    assert.equal(await page.inputValue("#phoneA4"),"443");
    await page.setViewportSize({width:1280,height:800});
    assert(await page.isVisible("#metroPanel"));
    assert.deepEqual(errors,[]);
    console.log("Offline relaunch, calibration and wide layout verified.");
  } finally { await browser.close(); }
}
server.listen(0,"127.0.0.1",()=>run().catch(e=>{console.error(e);process.exitCode=1}).finally(()=>server.close()));
