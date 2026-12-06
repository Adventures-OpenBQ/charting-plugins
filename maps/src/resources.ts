// Copyright 2026 SecretoftheUniverse.com LLC. SPDX-License-Identifier: AGPL-3.0-only
export type Invoke = (name: string,args: Record<string,unknown>,options?:{signal?:AbortSignal;timeout?:number})=>Promise<[unknown,DataView[]]>;
const canceled=()=>new Error("Map resource request canceled");
const ROUTE="map-resource";
const MAX_BYTES=8*1024*1024;
/** The frame has no network access. Package files come from core:asset:read and
 * declared map sources from the map-resource backend route. */
export class PackageResources {
  private readonly controller=new AbortController();
  private readonly urls=new Set<string>();
  private active=0;
  private readonly refused=new Map<string,string>();
  private readonly waiting:{start:()=>void;cancel:()=>void}[]=[];
  constructor(private readonly invoke:Invoke) {}
  private async call(name:string,args:Record<string,unknown>,signal?:AbortSignal) {
    if(this.controller.signal.aborted || signal?.aborted)throw canceled();
    const combined=signal ? AbortSignal.any([signal,this.controller.signal]) : this.controller.signal;
    const result=await this.invoke(name,args,{signal:combined,timeout:9000});
    if(combined.aborted)throw canceled();
    return result;
  }
  private static bytes([meta,buffers]:[unknown,DataView[]]) {
    if(!meta || typeof meta!=="object" || !Array.isArray(buffers) || buffers.length!==1 || !(buffers[0] instanceof DataView))throw Error("Invalid map resource buffer");
    const v=buffers[0];if(v.byteLength>MAX_BYTES || (meta as {size?:unknown}).size!==v.byteLength)throw Error("Invalid map resource buffer size");
    return v.buffer.slice(v.byteOffset,v.byteOffset+v.byteLength) as ArrayBuffer;
  }
  /** One route, two hosts: bdobb answers with the resource's bytes as a buffer;
   * a FINOS Workspace backend answers JSON, {geojson} or {error:{message}}. */
  private async route(request:Record<string,unknown>,signal?:AbortSignal):Promise<ArrayBuffer> {
    const refused=typeof request.id==="string" ? this.refused.get(request.id) : undefined;if(refused)throw Error(refused);
    const result=await this.call("core:backend:call",{route:ROUTE,args:request},signal);
    if(Array.isArray(result[1]) && result[1].length)return PackageResources.bytes(result);
    const value=result[0] as {geojson?:unknown;error?:{message?:unknown}}|null;
    if(value && typeof value==="object" && value.error && typeof value.error.message==="string") {
      const message=value.error.message.slice(0,300);
      // A source the backend cannot carry stays refused: no call per tile.
      if((value.error as {code?:unknown}).code==="binary_source" && typeof request.id==="string")this.refused.set(request.id,message);
      throw Error(message);
    }
    if(!value || typeof value!=="object" || typeof value.geojson!=="object" || value.geojson===null)throw Error("Invalid map resource answer");
    const bytes=new TextEncoder().encode(JSON.stringify(value.geojson));
    if(bytes.byteLength>MAX_BYTES)throw Error("Invalid map resource buffer size");
    return bytes.buffer as ArrayBuffer;
  }
  async asset(path:string) {return PackageResources.bytes(await this.call("core:asset:read",{path}));}
  map(request:Record<string,unknown>,signal?:AbortSignal):Promise<ArrayBuffer> {
    if(this.controller.signal.aborted || signal?.aborted)return Promise.reject(canceled());
    if(this.waiting.length>=64)return Promise.reject(Error("Map resource queue is full"));
    return new Promise((resolve,reject)=>{
      let timer:ReturnType<typeof setTimeout>|undefined;
      const cleanup=()=>{clearTimeout(timer);signal?.removeEventListener("abort",entry.cancel);};
      const entry={
        start:()=>{
          cleanup();this.active++;
          this.route(request,signal).then(resolve,reject).finally(()=>{this.active--;this.waiting.shift()?.start();});
        },
        cancel:()=>{cleanup();const i=this.waiting.indexOf(entry);if(i>=0)this.waiting.splice(i,1);reject(canceled());},
      };
      if(this.active<4)entry.start();else{this.waiting.push(entry);signal?.addEventListener("abort",entry.cancel,{once:true});timer=setTimeout(entry.cancel,8000);}
    });
  }
  blob(bytes:ArrayBuffer,type:string) {
    if(this.controller.signal.aborted)throw canceled();
    const url=URL.createObjectURL(new Blob([bytes],{type}));this.urls.add(url);return url;
  }
  dispose() {this.controller.abort();for(const entry of [...this.waiting])entry.cancel();for(const url of this.urls)URL.revokeObjectURL(url);this.urls.clear();}
}
