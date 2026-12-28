export interface UploadedFile {
  filename: string;
  mime: string;
  data: Buffer;
}

export function parseMultipart(
  body: Buffer,
  contentType: string,
): { fields: Record<string, string>; files: Record<string, UploadedFile> } {
  const match = /boundary=(?:"([^"]+)"|([^;]+))/i.exec(contentType);
  if (!match) throw new Error("Missing multipart boundary");
  const boundary = match[1] || match[2];
  const delim = Buffer.from(`--${boundary}`);
  const fields: Record<string, string> = {};
  const files: Record<string, UploadedFile> = {};

  let start = body.indexOf(delim);
  while (start !== -1) {
    const next = body.indexOf(delim, start + delim.length);
    if (next === -1) break;
    let part = body.subarray(start + delim.length, next);
    if (part.subarray(0, 2).toString() === "\r\n") part = part.subarray(2);
    if (part.subarray(part.length - 2).toString() === "\r\n") part = part.subarray(0, part.length - 2);
    const headerEnd = part.indexOf("\r\n\r\n");
    if (headerEnd !== -1) {
      const headers = part.subarray(0, headerEnd).toString("utf8");
      const data = part.subarray(headerEnd + 4);
      const nameMatch = /name="([^"]+)"/i.exec(headers);
      const fileMatch = /filename="([^"]*)"/i.exec(headers);
      const mimeMatch = /Content-Type:\s*([^\r\n]+)/i.exec(headers);
      if (nameMatch) {
        if (fileMatch) {
          files[nameMatch[1]] = {
            filename: fileMatch[1] || "upload.bin",
            mime: mimeMatch ? mimeMatch[1].trim() : "application/octet-stream",
            data,
          };
        } else {
          fields[nameMatch[1]] = data.toString("utf8");
        }
      }
    }
    start = next;
  }
  return { fields, files };
}
