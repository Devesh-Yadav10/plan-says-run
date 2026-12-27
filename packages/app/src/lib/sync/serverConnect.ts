import { registerPlugin } from '@capacitor/core';

// Whose key it is: the runner's server when left out
type KeyOf = { of?: 'server' | 'intervals' };

export type ServerConnectPlugin = {
  signIn(o: { url: string; callbackScheme: string }): Promise<{ url: string }>;
  getKey(o?: KeyOf): Promise<{ key?: string }>;
  setKey(o: { key: string } & KeyOf): Promise<void>;
  deleteKey(o?: KeyOf): Promise<void>;
  // Only on Android. Asks the runner when the address is in the home network and Android keeps that
  // from the app until they allow it. denied can also be the answer of an earlier time: Android stops
  // showing the question. Rejects with 'invalidUrl', or 'failed' when it could not check or ask
  allowLocalNetwork(o: { url: string }): Promise<{ access: 'notNeeded' | 'granted' | 'denied' }>;
};

// The keys live only in the Keychain. On the web every method rejects
export const ServerConnect = registerPlugin<ServerConnectPlugin>('ServerConnect');
