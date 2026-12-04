/* Shared PDF preview sizing and default zoom; originals stay unchanged. */
(()=>{
 'use strict';if(window.PHBPDF)return;
 function fitWidth(value){
  if(!value||value==='about:blank')return value;
  const [base,...fragment]=String(value).split('#'),params=new URLSearchParams(fragment.join('#'));
  if(params.has('zoom')||params.has('view'))return value;
  params.set('view','FitH');params.set('zoom','page-width');return base+'#'+params;
 }
 const previews=new Set(),originals=new WeakMap();let pending=false;
 const observer=typeof ResizeObserver==='function'?new ResizeObserver(schedule):null;
 function schedule(){if(!pending){pending=true;requestAnimationFrame(()=>{pending=false;fitPreviews();});}}
 function viewportBottom(){
  // Embedded workflows inherit the outer UI scale. Compare physical bounds,
  // including clipping by the app frame, before converting back to CSS pixels.
  let bottom=innerHeight,view=window,offset=0,scale=1;
  try{while(view.frameElement){const rect=view.frameElement.getBoundingClientRect(),ratio=rect.height/view.innerHeight;
   if(!ratio)break;offset=rect.top+offset*ratio;scale*=ratio;view=view.parent;
   bottom=Math.min(bottom,(view.innerHeight-offset)/scale);
  }}catch(_){} // A standalone/cross-origin host still has its own viewport.
  return bottom;
 }
 function unscaleViewer(frame){
  // Chromium's native PDF scroll extent is incorrect under ancestor CSS zoom.
  // Cancel that scale on the PDF iframe itself. Percentage width still fills
  // its pane, while the PDF gets a real, unscaled viewport.
  let scale=1,node=frame.parentElement,view=window;
  try{while(node){scale*=Number.parseFloat(view.getComputedStyle(node).zoom)||1;
   if(node.parentElement)node=node.parentElement;
   else if(view.frameElement){node=view.frameElement;view=view.parent;}
   else node=null;
  }}catch(_){}
  frame.style.zoom=String(1/scale);
 }
 function fitPreviews(){
  for(const frame of previews){
   if(!frame.isConnected){observer?.unobserve(frame);previews.delete(frame);continue;}
   const pane=frame.closest('.phb-inline-pdf');if(!pane)continue;
   unscaleViewer(frame);const rect=frame.getBoundingClientRect();
   if(!rect.height||!rect.width)continue;
   const saved=originals.get(frame);
   // Stacked mobile previews scroll with the page; do not shrink them as they
   // enter the viewport. Only the sticky, side-by-side viewer needs a height cap.
   if(getComputedStyle(pane).position!=='sticky'){
    frame.style.maxHeight=saved.maxHeight;frame.style.minHeight=saved.minHeight;continue;
   }
   let bottom=viewportBottom();
   for(let node=pane.parentElement;node&&node!==document.body;node=node.parentElement){
    if(/^(auto|scroll|hidden|clip)$/.test(getComputedStyle(node).overflowY))bottom=Math.min(bottom,node.getBoundingClientRect().bottom);
   }
   const dialog=pane.closest('.phb-workflow-dialog');
   for(const footer of dialog?.querySelectorAll('.offer-editor-footer,.receipt-review-actions')||[]){
    const box=footer.getBoundingClientRect();
    if(box.width&&box.left<rect.right&&box.right>rect.left&&['sticky','fixed'].includes(getComputedStyle(footer).position)){
     // Reserve its height, not its current top: otherwise resizing the PDF
     // moves the footer upward and causes a shrinking feedback loop.
     bottom-=box.height;
    }
   }
   const scale=rect.height/frame.offsetHeight||1;
   const available=Math.floor((bottom-rect.top-16)/scale);
   if(available<180)continue;
   frame.style.minHeight='0px';frame.style.maxHeight=available+'px';
  }
 }
 function decorate(root){
  if(!(root instanceof Element))return;
  const frames=root.matches('iframe[src],a[href]')?[root]:root.querySelectorAll('iframe[src],a[href]');
  for(const frame of frames){const attr=frame.matches('a')?'href':'src';if(attr==='href'&&(frame.hasAttribute('download')||frame.target!=='_blank'))continue;const source=frame.getAttribute(attr);if(!source)continue;
   try{const url=new URL(source,location.href);if(url.origin!==location.origin||!url.pathname.startsWith('/api/')||!(/preview|\/document$|\.pdf$/i.test(url.pathname)))continue;
    const fitted=fitWidth(source);if(fitted!==source)frame.setAttribute(attr,fitted);
    if(attr==='src'&&frame.closest('.phb-inline-pdf')&&!previews.has(frame)){
     previews.add(frame);originals.set(frame,{maxHeight:frame.style.maxHeight,minHeight:frame.style.minHeight});
     observer?.observe(frame);frame.addEventListener('load',schedule);
    }
   }catch(_){}
  }
 }
 window.PHBPDF={fitWidth};
 const start=()=>{decorate(document.documentElement);schedule();new MutationObserver(changes=>{for(const change of changes){if(change.type==='attributes')decorate(change.target);else for(const node of change.addedNodes)decorate(node);}schedule();}).observe(document.documentElement,{subtree:true,childList:true,attributes:true,attributeFilter:['src','href','open','hidden']});
  window.addEventListener('resize',schedule,{passive:true});document.addEventListener('scroll',schedule,{capture:true,passive:true});
  window.addEventListener('phb-display-change',schedule);
 };
 if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',start,{once:true});else start();
})();
