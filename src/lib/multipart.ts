import type { Request } from 'express';

export interface ParsedMultipartFile {
  fieldName: string;
  fileName: string;
  mimeType: string;
  buffer: Buffer;
}

export interface ParsedMultipartResult {
  fields: Record<string, string>;
  files: ParsedMultipartFile[];
}

export interface MultipartOptions {
  maxFiles?: number;
  maxFileBytes?: number;
  maxTotalBytes?: number;
}

function extractBoundary(contentType: string): string | null {
  const match = contentType.match(/boundary=(?:"([^"]+)"|([^;\s]+))/i);
  const raw = (match?.[1] || match?.[2] || '').trim();
  if (!raw || raw.length > 200) return null;
  return raw;
}

function parseContentDisposition(header: string): { name?: string; filename?: string } {
  const out: { name?: string; filename?: string } = {};
  const nameMatch = header.match(/;\s*name="([^"]*)"/i) || header.match(/;\s*name=([^;\s]+)/i);
  if (nameMatch?.[1]) out.name = nameMatch[1];

  const fnUtf8Match = header.match(/;\s*filename\*=UTF-8''([^;\s]+)/i);
  if (fnUtf8Match?.[1]) {
    try {
      out.filename = decodeURIComponent(fnUtf8Match[1]);
    } catch {
      out.filename = fnUtf8Match[1];
    }
  } else {
    const fnMatch = header.match(/;\s*filename="([^"]*)"/i) || header.match(/;\s*filename=([^;\s]+)/i);
    if (fnMatch?.[1]) out.filename = fnMatch[1];
  }
  return out;
}

/**
 * Parses RFC 7578 multipart/form-data strictly within memory and size caps.
 * Zero temporary files, zero external dependencies, strict DoS limits.
 */
export function parseMultipartBuffer(
  body: Buffer,
  contentType: string,
  options: MultipartOptions = {},
): ParsedMultipartResult {
  const maxFiles = options.maxFiles ?? 8;
  const maxFileBytes = options.maxFileBytes ?? 5 * 1024 * 1024;
  const boundary = extractBoundary(contentType);
  if (!boundary) {
    throw new Error('MULTIPART_INVALID_BOUNDARY');
  }

  const delimiter = Buffer.from(`--${boundary}`);
  const crlfCrlf = Buffer.from('\r\n\r\n');
  const fields: Record<string, string> = {};
  const files: ParsedMultipartFile[] = [];

  let pos = body.indexOf(delimiter);
  if (pos === -1) {
    throw new Error('MULTIPART_EMPTY');
  }

  while (pos !== -1) {
    pos += delimiter.length;
    // Closing delimiter `--boundary--`
    if (body.subarray(pos, pos + 2).toString('ascii') === '--') break;
    // Skip CRLF after delimiter
    if (body[pos] === 13 && body[pos + 1] === 10) pos += 2;
    else if (body[pos] === 10) pos += 1;

    const nextBoundary = body.indexOf(delimiter, pos);
    if (nextBoundary === -1) break;

    const headerEnd = body.indexOf(crlfCrlf, pos);
    if (headerEnd === -1 || headerEnd >= nextBoundary) {
      pos = nextBoundary;
      continue;
    }

    const headerBlock = body.subarray(pos, headerEnd).toString('utf8');
    let contentEnd = nextBoundary;
    if (contentEnd >= 2 && body[contentEnd - 2] === 13 && body[contentEnd - 1] === 10) {
      contentEnd -= 2;
    } else if (contentEnd >= 1 && body[contentEnd - 1] === 10) {
      contentEnd -= 1;
    }
    const contentBuf = body.subarray(headerEnd + 4, contentEnd);

    let disposition = '';
    let partContentType = 'application/octet-stream';
    for (const line of headerBlock.split(/\r?\n/)) {
      const colonIdx = line.indexOf(':');
      if (colonIdx === -1) continue;
      const key = line.slice(0, colonIdx).trim().toLowerCase();
      const val = line.slice(colonIdx + 1).trim();
      if (key === 'content-disposition') disposition = val;
      else if (key === 'content-type') partContentType = val.split(';')[0]?.trim().toLowerCase() || 'application/octet-stream';
    }

    const meta = parseContentDisposition(disposition);
    if (meta.name) {
      if (meta.filename !== undefined) {
        if (contentBuf.length > 0) {
          if (files.length >= maxFiles) {
            throw new Error('TOO_MANY_FILES');
          }
          if (contentBuf.length > maxFileBytes) {
            throw new Error('FILE_TOO_LARGE');
          }
          files.push({
            fieldName: meta.name,
            fileName: meta.filename || 'image.jpg',
            mimeType: partContentType,
            buffer: Buffer.from(contentBuf),
          });
        }
      } else {
        fields[meta.name] = contentBuf.toString('utf8');
      }
    }

    pos = nextBoundary;
  }

  return { fields, files };
}

export async function readMultipartRequest(
  req: Request,
  options: MultipartOptions = {},
): Promise<ParsedMultipartResult> {
  const contentType = String(req.headers['content-type'] || '');
  if (!contentType.toLowerCase().includes('multipart/form-data')) {
    throw new Error('NOT_MULTIPART');
  }
  const maxTotalBytes = options.maxTotalBytes ?? 42 * 1024 * 1024;
  const declaredLen = Number(req.headers['content-length'] || 0);
  if (declaredLen > maxTotalBytes) {
    throw new Error('PAYLOAD_TOO_LARGE');
  }

  const chunks: Buffer[] = [];
  let total = 0;

  await new Promise<void>((resolve, reject) => {
    req.on('data', (chunk: Buffer) => {
      total += chunk.length;
      if (total > maxTotalBytes) {
        reject(new Error('PAYLOAD_TOO_LARGE'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => resolve());
    req.on('error', (err) => reject(err));
  });

  return parseMultipartBuffer(Buffer.concat(chunks), contentType, options);
}
