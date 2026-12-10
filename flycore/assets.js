// flycore/assets.js — tiny manifest-driven asset loader with graceful fallback.
// Later modules (studio / paint) can reuse it for their own manifests.

import { GLTFLoader } from './vendor/GLTFLoader.js';

export class AssetManager {
  /**
   * @param {{id:string,url:string,type:string,license?:string,credit?:string}[]} manifest
   */
  constructor(manifest = []) {
    this.manifest = manifest;
    this.cache = new Map();
    this.loaded = new Map();
    this.errors = [];
    this.loader = new GLTFLoader();
  }

  entry(id) {
    return this.manifest.find((m) => m.id === id) || null;
  }

  async loadGLTF(url, onProgress = null) {
    if (this.cache.has(url)) return this.cache.get(url);
    const promise = new Promise((resolve, reject) => {
      this.loader.load(
        url,
        (gltf) => resolve(gltf),
        (ev) => {
          if (onProgress && ev.total) onProgress(ev.loaded / ev.total);
        },
        (err) => reject(err),
      );
    });
    this.cache.set(url, promise);
    return promise;
  }

  async load(id, onProgress = null) {
    const e = this.entry(id);
    if (!e) throw new Error(`unknown asset: ${id}`);
    try {
      let value;
      if (e.type === 'gltf') value = await this.loadGLTF(e.url, onProgress);
      else if (e.type === 'json') value = await (await fetch(e.url)).json();
      this.loaded.set(id, value);
      return value;
    } catch (err) {
      this.errors.push({ id, url: e.url, error: String(err) });
      return null;
    }
  }

  get(id) {
    return this.loaded.get(id) || null;
  }
}
