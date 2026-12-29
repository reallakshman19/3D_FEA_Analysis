export interface GmshEmscriptenFs {
  writeFile(path: string, data: Uint8Array | string): void;
  readFile(path: string): Uint8Array;
  unlink(path: string): void;
}

export interface GmshApi {
  FS: GmshEmscriptenFs;
  initialize(readConfigFiles?: boolean, run?: boolean): void;
  finalize(): void;
  clear(): void;
  write(filename: string): void;
  option: { setNumber(name: string, value: number): void; getNumber(name:string):{value:number} };
  model: {
    add(name: string): void;
    remove(): void;
    getEntities(dim?: number): { dimTags: number[] };
    getBoundary(
      dimTags: ReadonlyArray<number>,
      combined?: boolean,
      oriented?: boolean,
      recursive?: boolean
    ): { outDimTags: number[] };
    getClosestPoint(dim:number,tag:number,coord:number[]):{closestCoord:number[];parametricCoord:number[]}; isInside(dim:number,tag:number,coord:number[],parametric?:boolean):number;
    getValue(dim:number,tag:number,parametricCoord:number[]):{coord:number[]};
    getParametrizationBounds(dim:number,tag:number):{min:number[];max:number[]};
    getBoundingBox(
      dim: number,
      tag: number
    ): { xmin: number; ymin: number; zmin: number; xmax: number; ymax: number; zmax: number };
    addPhysicalGroup(dim: number, tags: number[], tag?: number, name?: string): number;
    occ: {
      importShapes(filename: string, highestDimOnly?: boolean, format?: string): { outDimTags: number[] };
      fragment(
        objectDimTags: ReadonlyArray<number>,
        toolDimTags: ReadonlyArray<number>,
        tag?: number,
        removeObject?: boolean,
        removeTool?: boolean
      ): { outDimTags: number[]; outDimTagsMap: number[][] };
      synchronize(): void;
      getMass(dim: number, tag: number): { mass: number };
      getCenterOfMass(dim: number, tag: number): { x: number; y: number; z: number };
    };
    mesh: {
      field:{add(type:string,tag?:number):number;setNumber(tag:number,option:string,value:number):void;setNumbers(tag:number,option:string,values:number[]):void;setAsBackgroundMesh(tag:number):void};
      generate(dim: number): void;
      setTransfiniteCurve(tag:number,numNodes:number):void;setTransfiniteSurface(tag:number):void;setRecombine(dim:number,tag:number):void;setTransfiniteVolume(tag:number):void;
      getElementProperties(type:number):{dim:number;order:number;numNodes:number;numPrimaryNodes:number;localNodeCoord:number[]};
      getNodes(
        dim?: number,
        tag?: number,
        includeBoundary?: boolean,
        returnParametricCoord?: boolean
      ): { nodeTags: number[]; coord: number[]; parametricCoord: number[] };
      getElements(
        dim?: number,
        tag?: number
      ): { elementTypes: number[]; elementTags: number[][]; nodeTags: number[][] };
    };
  };
}

let gmshPromise: Promise<GmshApi> | null = null;
let gmshCached: GmshApi | null = null;
let initialized = false;

export function resolveSafeThreadCount(): number {
  const canUseThreads =
    typeof SharedArrayBuffer !== "undefined" &&
    (typeof globalThis.crossOriginIsolated === "boolean" ? globalThis.crossOriginIsolated : false);
  if (!canUseThreads) return 1;
  const cores = typeof navigator !== "undefined" ? navigator.hardwareConcurrency || 4 : 4;
  return Math.max(1, Math.min(cores, 8));
}

export async function loadGmshWasm(): Promise<GmshApi> {
  if (gmshCached && initialized) return gmshCached;
  if (!gmshPromise) {
    gmshPromise = (async () => {
      const mod: Record<string, unknown> = await import("@loumalouomega/gmsh-wasm");
      const factory = (mod.default ?? mod.createGmsh ?? mod.initGmsh) as
        | ((opts?: Record<string, unknown>) => Promise<GmshApi>)
        | undefined;
      if (typeof factory !== "function") {
        throw new Error("Gmsh WASM factory export not found in @loumalouomega/gmsh-wasm.");
      }
      const instance = await factory();
      instance.initialize();
      instance.option.setNumber("General.Terminal", 0);
      instance.option.setNumber("General.NumThreads", resolveSafeThreadCount());
      gmshCached = instance;
      initialized = true;
      return instance;
    })().catch((err) => { gmshPromise = null; throw err; });
  }
  return gmshPromise;
}

export function disposeGmshWasm(): void {
  if (gmshCached && initialized) {
    try { gmshCached.clear(); gmshCached.finalize(); } catch { /* ignore */ }
  }
  gmshCached = null;
  gmshPromise = null;
  initialized = false;
}
