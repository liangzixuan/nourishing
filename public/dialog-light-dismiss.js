export function setDialogDismissible(dialog,allowed){
 if(!dialog)return;
 dialog.setAttribute('closedby',allowed===false?'closerequest':'any');
}

// Uses declarative <dialog closedby="any"> where supported and falls back to
// two-phase pointerdown + pointerup outside-bounds checks on engines without closedBy.
export function enableDialogLightDismiss(dialog,onDismiss=()=>dialog.close(),{canDismiss}={}){
 setDialogDismissible(dialog,!canDismiss||canDismiss()!==false);
 if(canDismiss){
  dialog.addEventListener('pointerdown',()=>{
   setDialogDismissible(dialog,canDismiss()!==false);
  },{capture:true});
 }
 if(!('closedBy' in HTMLDialogElement.prototype)){
  const outside=event=>{
   const r=dialog.getBoundingClientRect();
   return event.clientX<r.left||event.clientX>r.right||event.clientY<r.top||event.clientY>r.bottom;
  };
  let pressedOutside=false;
  dialog.addEventListener('pointerdown',event=>{
   pressedOutside=event.target===dialog&&outside(event);
  });
  dialog.addEventListener('pointerup',event=>{
   const dismiss=pressedOutside&&event.target===dialog&&outside(event)&&(!canDismiss||canDismiss()!==false);
   pressedOutside=false;
   if(dismiss)onDismiss();
  });
 }
}
