export function registerOfflineServiceWorker(): void {
  if (typeof window === "undefined" || !("serviceWorker" in navigator)) return;
  if (!import.meta.env.PROD) return;
  const register=()=>void navigator.serviceWorker.register("./sw.js",{scope:"./"}).catch(err=>console.warn("[pwa] Service worker registration failed:",err));
  // React effects can run after load on a fast, cached static page.
  if(document.readyState==="complete")register();
  else window.addEventListener("load",register,{once:true});
}
