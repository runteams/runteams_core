/* Horizontal wheel scrolling on the board. */
let _boardWheelMode="",_boardWheelLockUntil=0,_boardWheelClassTimer=0;
function boardWheelDelta(event){
  const now=Date.now(),dx=Number(event.deltaX)||0,dy=Number(event.deltaY)||0,shiftScroll=event.shiftKey&&Math.abs(dy)>0,horizontal=Math.abs(dx)>.5&&Math.abs(dx)>=Math.abs(dy)*.65;
  if(horizontal){_boardWheelMode="x";_boardWheelLockUntil=now+260;return dx;}
  if(shiftScroll){_boardWheelMode="shift";_boardWheelLockUntil=now+260;return dy;}
  if(now<_boardWheelLockUntil){_boardWheelLockUntil=now+260;return _boardWheelMode==="shift"?dy:dx;}
  _boardWheelMode="";return null;
}
function markBoardWheelGesture(){
  document.documentElement.classList.add("board-wheel-active");clearTimeout(_boardWheelClassTimer);_boardWheelClassTimer=setTimeout(()=>document.documentElement.classList.remove("board-wheel-active"),360);
}
function scrollBoardFromWheel(event,boardElement){
  if(!boardElement)return false;const delta=boardWheelDelta(event);if(delta==null)return false;
  markBoardWheelGesture();event.preventDefault();event.stopPropagation();const max=Math.max(0,boardElement.scrollWidth-boardElement.clientWidth);if(max<=1)return true;
  const next=Math.max(0,Math.min(max,boardElement.scrollLeft+delta));if(next!==boardElement.scrollLeft)boardElement.scrollLeft=next;return true;
}
function boardWheelCapture(event){
  const target=event.target instanceof Element?event.target:null;if(!target)return;
  const boardElement=target.closest(".board");if(boardElement){scrollBoardFromWheel(event,boardElement);return;}
  const drawerElement=target.closest(".pipeline-layout > #rgDrawer");if(drawerElement)isolateDrawerHorizontalWheel(event,drawerElement);
}
