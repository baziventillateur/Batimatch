/** Byte-first formats shared by storage writers and device downloads. No browser globals. */
export interface FileFormat { mime: string; ext: string; image?: boolean; active?: boolean }
const format = (mime: string, ext: string, image = false): FileFormat => ({ mime, ext, image });
export function detectFileFormat(bytes: Uint8Array, name = ''): FileFormat {
  const at = (s: string, offset = 0) => [...s].every((c,i) => bytes[offset+i] === c.charCodeAt(0));
  const head = new TextDecoder().decode(bytes.subarray(0, 65536)).replace(/^\uFEFF/, '').trimStart();
  if (bytes[0]===137 && at('PNG\r\n\x1a\n',1)) return format('image/png','png',true);
  if (bytes[0]===255 && bytes[1]===216 && bytes[2]===255) return format('image/jpeg','jpg',true);
  if (at('RIFF') && at('WEBP',8)) return format('image/webp','webp',true);
  if (at('GIF87a') || at('GIF89a')) return format('image/gif','gif',true);
  if (at('BM')) return format('image/bmp','bmp',true);
  if (at('%PDF-')) return format('application/pdf','pdf');
  if (at('ftyp',4)) {
    const brands = new TextDecoder().decode(bytes.subarray(8,Math.min(bytes.length,64)));
    if (/avif|avis/.test(brands)) return format('image/avif','avif',true);
    if (/heic|heix|hevc|hevx/.test(brands)) return format('image/heic','heic',true);
    if (/mif1|msf1/.test(brands)) return format('image/heif','heif',true);
    if (/qt  /.test(brands)) return format('video/quicktime','mov');
    if(/isom|iso[2-9]|mp4[12]|M4V |MSNV/.test(brands))return format('video/mp4','mp4');
    return format('application/octet-stream','bin');
  }
  if (/^(?:<\?xml[^>]*>\s*)?(?:<!--[\s\S]*?-->\s*)*<svg[\s>]/i.test(head)) {
    const text=new TextDecoder().decode(bytes);
    if(/<script\b|\bon\w+\s*=|javascript:/i.test(text))return {mime:'text/plain',ext:'txt',active:true};
    return format('image/svg+xml','svg',true);
  }
  if (/^(?:<!doctype\s+html|<html|<head|<body|<script|<iframe|<div|<style)\b/i.test(head) || /\.(?:html?|[cm]?js)$/i.test(name)) return {mime:'text/plain',ext:'txt',active:true};
  if (at('PK\x03\x04') || at('PK\x05\x06')) {
    // ZIP directory filenames are uncompressed, including OOXML's content roots.
    const directory = new TextDecoder().decode(bytes.subarray(Math.max(0,bytes.length-262144)));
    if (directory.includes('[Content_Types].xml')) {
      if (directory.includes('word/')) return format('application/vnd.openxmlformats-officedocument.wordprocessingml.document','docx');
      if (directory.includes('xl/')) return format('application/vnd.openxmlformats-officedocument.spreadsheetml.sheet','xlsx');
      if (directory.includes('ppt/')) return format('application/vnd.openxmlformats-officedocument.presentationml.presentation','pptx');
    }
    return format('application/zip','zip');
  }
  if (at('\xd0\xcf\x11\xe0\xa1\xb1\x1a\xe1')) {
    const ext=name.split('.').pop()?.toLowerCase();
    return ext==='xls'?format('application/vnd.ms-excel','xls'):ext==='ppt'?format('application/vnd.ms-powerpoint','ppt'):format('application/msword','doc');
  }
  if (at('RIFF') && at('WAVE',8)) return format('audio/wav','wav');
  if (at('ID3') || bytes[0]===255 && (bytes[1]&224)===224) return format('audio/mpeg','mp3');
  if (at('OggS')) return format('audio/ogg','ogg');
  if (bytes[0]===0x1a && bytes[1]===0x45 && bytes[2]===0xdf && bytes[3]===0xa3) return format('video/webm','webm');
  if (/^[\[{]/.test(head)) { try { JSON.parse(new TextDecoder().decode(bytes)); return format('application/json','json'); } catch { /* not JSON */ } }
  if (/^(?:From|To|Subject|MIME-Version):/i.test(head)&&/\r?\nContent-Type:/i.test(head))return format('message/rfc822','eml');
  if (bytes.length && !bytes.subarray(0,4096).some(b=>b===0)) return format(/\.csv$/i.test(name)?'text/csv':'text/plain', /\.csv$/i.test(name)?'csv':'txt');
  return format('application/octet-stream','bin');
}