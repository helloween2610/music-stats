import AppKit
import WebKit
let app = NSApplication.shared
app.setActivationPolicy(.accessory)
class Probe: NSObject, WKNavigationDelegate, WKScriptMessageHandler {
 var web:WKWebView!
 var phase=0
 func userContentController(_ userContentController:WKUserContentController,didReceive message:WKScriptMessage){print("PROBE",message.body)}
 func webView(_ webView:WKWebView,didFinish navigation:WKNavigation!){
  DispatchQueue.main.asyncAfter(deadline:.now()+5){ self.check() }
 }
 func check(){
  let js = """
  (async()=>{
    const root=document.querySelector('#app');
    const errors=window.__probeErrors||[];
    const text=root?.innerText||'';
    const result={path:location.href,config:!!window.APP_CONFIG,idb:typeof indexedDB,visibility:document.visibilityState,ready:document.readyState,scripts:[...document.scripts].map(x=>x.src),phase:\(phase),rootNodes:root?.querySelectorAll('*').length||0,text:text.slice(0,150),errors};
    try {
      const disk=await import('/probe-cover.js');
      if(\(phase)==0)await disk.savePlaylistCover({key:'probe',updatedAt:'2026-12-02',blob:new Blob(['persistent-test'])});
      const rows=await disk.readSavedPlaylistCovers();
      result.persisted=await rows.find(x=>x.key==='probe')?.blob.text();
      if(\(phase)==1){await disk.removeSavedPlaylistCover('probe');result.deleted=(await disk.readSavedPlaylistCovers()).length===0;}
    }catch(e){result.diskError=String(e);}
    window.webkit.messageHandlers.probe.postMessage(JSON.stringify(result));
    return result.rootNodes>20&&errors.length===0&&result.persisted==='persistent-test'&&(\(phase)==0||result.deleted);
  })()
  """
  web.callAsyncJavaScript("return await "+js,arguments:[:],in:nil,in:.page){ result in
   switch result {
    case .success(let value):
     guard value as? Bool == true else {print("FAIL",value);exit(1)}
     if self.phase==0 {self.phase=1;self.web.load(URLRequest(url:URL(string:CommandLine.arguments[1])!))} else {print("PASS WebKit root and IndexedDB reload");exit(0)}
    case .failure(let error):print("FAIL",error);exit(1)
   }
  }
 }
}
let probe=Probe()
let configuration=WKWebViewConfiguration()
configuration.websiteDataStore = .nonPersistent()
configuration.userContentController.add(probe,name:"probe")
configuration.userContentController.addUserScript(WKUserScript(source:"""
window.__probeErrors=[];
window.addEventListener('error',e=>window.__probeErrors.push(e.message));
window.addEventListener('unhandledrejection',e=>window.__probeErrors.push(String(e.reason)));
window.fetch=async(input,options)=>{
 const path=new URL(typeof input==='string'?input:input.url,location.href).pathname;
 if(path==='/playlist-covers')return new Response(JSON.stringify({rows:[]}));
 throw new Error('Isolated offline smoke: '+path);
};
""",injectionTime:.atDocumentStart,forMainFrameOnly:true))
probe.web=WKWebView(frame:NSRect(x:0,y:0,width:1200,height:900),configuration:configuration)
probe.web.navigationDelegate=probe
let window=NSWindow(contentRect:NSRect(x:0,y:0,width:1200,height:900),styleMask:[.titled],backing:.buffered,defer:false)
window.contentView=probe.web
window.orderFrontRegardless()
probe.web.load(URLRequest(url:URL(string:CommandLine.arguments[1])!))
DispatchQueue.main.asyncAfter(deadline:.now()+25){print("TIMEOUT");exit(2)}
app.run()
