export function lockTextSelection() {
  const root=document.documentElement;
  const selection=window.getSelection();
  selection?.removeAllRanges();
  root.classList.add('shortcut-selection-lock');
  const stop=(event:Event)=>{if(event.target instanceof Element&&event.target.closest('input,textarea,[contenteditable="true"]'))return;event.preventDefault();event.stopPropagation();};
  document.addEventListener('selectstart',stop,true);
  document.addEventListener('dragstart',stop,true);
  document.addEventListener('contextmenu',stop,true);
  return () => {
    root.classList.remove('shortcut-selection-lock');
    window.getSelection()?.removeAllRanges();
    document.removeEventListener('selectstart',stop,true);
    document.removeEventListener('dragstart',stop,true);
    document.removeEventListener('contextmenu',stop,true);
  };
}
