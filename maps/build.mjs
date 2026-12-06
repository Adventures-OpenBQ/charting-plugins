// Copyright 2026 SecretoftheUniverse.com LLC. SPDX-License-Identifier: AGPL-3.0-only
import { build } from "esbuild";
import { buildGeography } from "./geography-build.mjs";
import { readFile,writeFile,mkdir,copyFile,rm,readdir,realpath } from "node:fs/promises";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { dirname,join } from "node:path";
import { createHash } from "node:crypto";
import { finosChecksum, FINOS_MAX_FILES } from "../tools/package.mjs";
const root=dirname(fileURLToPath(import.meta.url)),require=createRequire(import.meta.url);
const own=JSON.parse(await readFile(join(root,"package.json"),"utf8"));
const manifest=JSON.parse(await readFile(join(root,"src/plugin.json"),"utf8"));
// FINOS layout: dist/<id>/<version>/, plugin.json last with version and checksum.
const out=join(root,"dist",manifest.id,own.version);
const lib=dirname(require.resolve("maplibre-gl/package.json"));
if(JSON.parse(await readFile(join(lib,"package.json"),"utf8")).version!=="6.20.0")throw Error("Unreviewed MapLibre version");
await rm(join(root,"dist"),{recursive:true,force:true});await mkdir(join(out,"assets"),{recursive:true});
const common={bundle:true,minify:true,target:"es2022",legalComments:"eof",logLevel:"warning"};
// MapLibre 6.20's default opaque-origin worker factory fetches its blob and
// converts it to a data URL. Both operations violate the host's locked CSP.
// Build its reviewed worker as a self-contained classic script and construct
// ONLY a host-verified blob worker directly; never relax connect/worker policy.
const workerFactoryPatch={name:"maplibre-local-classic-worker",setup(plugin){
  plugin.onResolve({filter:/^maplibre-gl$/},()=>({path:join(lib,"dist/maplibre-gl-dev.mjs")}));
  plugin.onLoad({filter:/maplibre-gl-dev\.mjs$/},async()=>{
    const source=await readFile(join(lib,"dist/maplibre-gl-dev.mjs"),"utf8");
    const start=source.indexOf("async function workerFactory() {"),end=source.indexOf("\n// src/util/worker_pool.ts",start);
    if(start<0 || end<0 || createHash("sha256").update(source.slice(start,end)).digest("hex")!=="e676ad6362398e57ba20c3f4bf8377355623cd1a61856339bb8e042a5681534b")throw Error("MapLibre worker factory changed; review required");
    const replacement=`async function workerFactory() {
      const url=config.WORKER_URL;
      if(typeof url!=="string" || !url.startsWith("blob:"))throw new Error("Maps requires its verified local worker");
      return createWorker(url,false);
    }`;
    return {contents:source.slice(0,start)+replacement+source.slice(end),loader:"js",resolveDir:join(lib,"dist")};
  });
}};
await build({...common,entryPoints:[join(root,"src/render.ts")],outfile:join(out,"entry.js"),format:"esm",plugins:[workerFactoryPatch]});
// The worker's loadScript runs external worker plugins (the RTL text plugin and
// the like) with globalThis.eval. Maps loads none, and neither host's frame
// policy allows eval: replace that one call so the package holds no dynamic code.
const workerEvalPatch={name:"maplibre-worker-no-eval",setup(plugin){
  plugin.onLoad({filter:/maplibre-gl-worker\.mjs$/},async({path})=>{
    const source=await readFile(path,"utf8"),find=/\belse globalThis\.eval\([A-Za-z_$][\w$]*\)\}/g;
    if(source.match(find)?.length!==1 || /\beval\s*\(/.test(source.replace(find,"")))throw Error("MapLibre worker loadScript changed; review required");
    return {contents:source.replace(find,'else throw new Error("Maps does not load external worker scripts")}'),loader:"js",resolveDir:dirname(path)};
  });
}};
await build({...common,entryPoints:[join(lib,"dist/maplibre-gl-worker.mjs")],outfile:join(out,"assets/worker.cjs"),format:"iife",plugins:[workerEvalPatch]});
// FINOS Workspace's validator warns on these; the package must hold none.
for(const file of ["entry.js","assets/worker.cjs"])if(/\beval\s*\(|\bnew\s+Function\s*\(/.test(await readFile(join(out,file),"utf8")))throw Error(`Dynamic code in ${file}`);
const css=await readFile(join(lib,"dist/maplibre-gl.css"),"utf8")+'\n'+await readFile(join(root,"src/style.css"),"utf8");
await writeFile(join(out,"entry.css"),css);await copyFile(join(root,"..","LICENSE"),join(out,"LICENSE"));
await copyFile(join(lib,"LICENSE.txt"),join(out,"assets/MapLibre-LICENSE.txt"));
const visited=new Set(),notices=["Maps add-in third-party notices", "MapLibre GL JS 6.20.0 has a package-local worker factory adaptation; see WORKER.md in source."];
async function packageAt(name,from,optional=false) {
  for(let at=from;;at=dirname(at)) {
    const candidate=join(at,"node_modules",name);
    try {const p=JSON.parse(await readFile(join(candidate,"package.json"),"utf8"));if(p.name===name)return await realpath(candidate);}catch(error){if(!["ENOENT","ENOTDIR"].includes(error?.code))throw error;}
    if(dirname(at)===at)break;
  }
  if(optional)return null;throw Error(`Cannot locate installed license input: ${name}`);
}
async function collectLicenses(dir) {
  const pkg=JSON.parse(await readFile(join(dir,"package.json"),"utf8")),key=`${pkg.name}@${pkg.version}`;
  if(visited.has(key))return;visited.add(key);
  const names=(await readdir(dir)).filter(n=>/^licen[cs]e|^copying/i.test(n)).sort();
  if(!names.length && key==="murmurhash-js@1.0.0")names.push("README.md"); // reviewed complete MIT text in README
  if(!names.length)throw Error(`Review required: no license text for ${key}`);
  notices.push(`\n--- ${key} (${pkg.license??"see text"}) ---`);
  for(const name of names)notices.push(await readFile(join(dir,name),"utf8"));
  for(const name of Object.keys(pkg.dependencies??{}).sort())await collectLicenses(await packageAt(name,dir));
  for(const name of Object.keys(pkg.optionalDependencies??{}).sort()){const dep=await packageAt(name,dir,true);if(dep)await collectLicenses(dep);}
}
for(const name of ["sane-topojson","us-atlas","topojson-client"])await collectLicenses(await packageAt(name,root));
notices.push("Natural Earth geography and place data are public domain: https://www.naturalearthdata.com/about/terms-of-use/ . Boundary data include 2017 U.S. Census geography via us-atlas; dataset provenance is in assets/geography.json.");
await buildGeography(root,out);
for(const name of Object.keys(own.dependencies).sort())await collectLicenses(await packageAt(name,root));
await writeFile(join(out,"THIRD_PARTY_NOTICES.txt"),notices.join("\n\n")+"\n");
// The FINOS Workspace backend ships in the package: the API checks that the
// running backend's version digest matches these exact files. bdobb ignores it.
await mkdir(join(out,"backend"));
for(const name of ["identity.py","resources.py","server.py","requirements.txt"])await copyFile(join(root,"backend",name),join(out,"backend",name));
const built=(await readdir(out,{recursive:true,withFileTypes:true})).filter(e=>e.isFile()).length+1;
if(built>FINOS_MAX_FILES)throw Error(`${built} files: over FINOS's ${FINOS_MAX_FILES}`);
const checksum=finosChecksum(out);
await writeFile(join(out,"plugin.json"),JSON.stringify({...manifest,version:own.version,checksum},null,2)+"\n");
console.log(`Built Maps: dist/${manifest.id}/${own.version} (${built} files)\nchecksum ${checksum}`);
