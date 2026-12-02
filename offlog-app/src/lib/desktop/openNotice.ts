import { get, writable } from 'svelte/store';

export interface OpenNoticeAnswer { open: boolean; dontAsk: boolean }

interface OpenNoticeRequest {
  filename: string;
  size: number;
  thumbUrl: string | null;
  resolve: (a: OpenNoticeAnswer) => void;
}

export const openNoticeRequest = writable<OpenNoticeRequest | null>(null);

// Asks before an attachment opens in its Windows app (<OpenFileNotice/>,
// mounted once at the App root). A second ask while one is showing answers
// the first "no", as confirmAction() does, so no caller is left waiting.
export function askOpenFile(filename: string, size: number, thumbUrl: string | null = null): Promise<OpenNoticeAnswer> {
  return new Promise((resolve) => {
    get(openNoticeRequest)?.resolve({ open: false, dontAsk: false });
    openNoticeRequest.set({ filename, size, thumbUrl, resolve });
  });
}
