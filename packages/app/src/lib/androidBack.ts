import { Capacitor } from '@capacitor/core';
import { flushSync } from 'react-dom';
import { isSaving } from './export/saveFile';
import { pressBack } from './navigation';
import { closeTopSheet } from './sheets';
import { storageOnHold } from './storage';

// handled: the app stays, also when it can't go back now. leave: there is nothing to go back from
function back(): 'handled' | 'leave' {
  if (storageOnHold() || isSaving()) return 'handled';
  // It covers the page, which would change unseen
  if (document.getElementById('splash')) return 'leave';
  // Closed at once, so a second press doesn't close it again
  if (flushSync(closeTopSheet) !== 'none') return 'handled';
  return pressBack() ? 'handled' : 'leave';
}

// MainActivity asks this for every Back of Android, the button and the gesture
export function followAndroidBack(): void {
  if (Capacitor.getPlatform() === 'android') window.plansaysBack = back;
}
