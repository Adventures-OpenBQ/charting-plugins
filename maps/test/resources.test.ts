// Copyright 2026 SecretoftheUniverse.com LLC. SPDX-License-Identifier: AGPL-3.0-only
import { expect, test, vi } from "vitest";
import { PackageResources } from "../src/resources";
const buffer=(bytes:Uint8Array,meta:Record<string,unknown>={size:bytes.length})=>[meta,[new DataView(bytes.buffer)]];
test("package files use core:asset:read and declared sources the map-resource route", async () => {
  const bytes=new Uint8Array([1,2,3]);
  const invoke=vi.fn().mockResolvedValue(buffer(bytes,{contentType:"image/png",size:3}));
  const r=new PackageResources(invoke);
  expect(new Uint8Array(await r.asset("assets/worker.cjs"))).toEqual(bytes);
  expect(invoke).toHaveBeenLastCalledWith("core:asset:read",{path:"assets/worker.cjs"},expect.anything());
  const request={id:"tiles",endpoint:"maps/t/{z}/{x}/{y}.png",kind:"raster-tiles",z:1,x:0,y:1};
  expect(new Uint8Array(await r.map(request))).toEqual(bytes);
  expect(invoke).toHaveBeenLastCalledWith("core:backend:call",{route:"map-resource",args:request},expect.anything());
  r.dispose();await expect(r.map({id:"tiles"})).rejects.toThrow(/cancel/i);
});
test("a FINOS Workspace backend answers GeoJSON as JSON", async () => {
  const geojson={type:"FeatureCollection",features:[]};
  const r=new PackageResources(vi.fn().mockResolvedValue([{geojson},[]]));
  const bytes=await r.map({id:"d",endpoint:"maps/d.geojson",kind:"geojson"});
  expect(JSON.parse(new TextDecoder().decode(bytes))).toEqual(geojson);
});
test("a backend refusal reaches the card as its message", async () => {
  const r=new PackageResources(vi.fn().mockResolvedValue([{error:{code:"binary_source",message:"Raster tiles need bdobb"}},[]]));
  await expect(r.map({id:"t",endpoint:"x/{z}/{x}/{y}.png",kind:"raster-tiles",z:0,x:0,y:0})).rejects.toThrow("Raster tiles need bdobb");
  const odd=new PackageResources(vi.fn().mockResolvedValue([{rows:[]},[]]));
  await expect(odd.map({id:"d",endpoint:"d.geojson",kind:"geojson"})).rejects.toThrow(/invalid map resource answer/i);
});
test("rejects malformed host buffers and never returns a late disposed result", async () => {
  let finish!: (v:unknown)=>void;
  const invoke=vi.fn().mockImplementation(()=>new Promise(resolve=>{finish=resolve;}));
  const r=new PackageResources(invoke);const pending=r.map({id:"x"});r.dispose();
  finish(buffer(new Uint8Array([1])));
  await expect(pending).rejects.toThrow(/cancel/i);
  const invalid=new PackageResources(vi.fn().mockResolvedValue([{size:1},[]]));
  await expect(invalid.asset("assets/worker.cjs")).rejects.toThrow(/buffer/i);
  const sized=new PackageResources(vi.fn().mockResolvedValue(buffer(new Uint8Array([1,2]),{size:3})));
  await expect(sized.map({id:"x"})).rejects.toThrow(/size/i);
});
test("tile bursts queue behind four host reads and disposal cancels queued work",async()=>{
 const invoke=vi.fn().mockImplementation((_name,_args,options)=>new Promise((_resolve,reject)=>options.signal.addEventListener('abort',()=>reject(Error('canceled')))));
 const r=new PackageResources(invoke),pending=Array.from({length:9},()=>r.map({id:'tiles'}).catch(e=>e));
 await Promise.resolve();try{expect(invoke).toHaveBeenCalledTimes(4);}finally{r.dispose();await Promise.all(pending);}
});
test("abort passes the signal to the host call",async()=>{
 const invoke=vi.fn().mockImplementation((_name,_args,options)=>new Promise((_resolve,reject)=>options.signal.addEventListener('abort',()=>reject(Error('canceled')))));
 const r=new PackageResources(invoke),controller=new AbortController();
 const pending=r.map({id:'tiles',z:1,x:0,y:0},controller.signal).catch(e=>e);
 try{controller.abort();expect(String(await pending)).toMatch(/cancel/i);}finally{r.dispose();}
});
