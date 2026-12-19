import * as pdfjsLib from 'pdfjs-dist';
import workerUrl from './pdfWorker';

pdfjsLib.GlobalWorkerOptions.workerSrc = workerUrl;

export const pdfjs = pdfjsLib;
