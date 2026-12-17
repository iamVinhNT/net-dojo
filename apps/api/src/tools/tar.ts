import zlib from 'node:zlib';

/**
 * Dependency-free tar reader using node:zlib to decompress and extract
 * a single named member from a .tar.gz archive Buffer.
 */
export function extractTarGzMember(archiveBuffer: Buffer, targetMember: string): Buffer {
  const tarBuffer = zlib.gunzipSync(archiveBuffer, {
    maxOutputLength: 256 * 1024 * 1024,
  });
  let offset = 0;
  let nextFileName: string | null = null;
  let lastMatch: { isRegular: boolean; size: number; buffer: Buffer; typeFlag: string } | null = null;

  while (offset + 512 <= tarBuffer.length) {
    const header = tarBuffer.subarray(offset, offset + 512);

    // EOF: 512-byte block of all zeros
    let isZero = true;
    for (let i = 0; i < 512; i++) {
      if (header[i] !== 0) {
        isZero = false;
        break;
      }
    }
    if (isZero) {
      break;
    }

    let name: string;
    if (nextFileName) {
      name = nextFileName;
      nextFileName = null;
    } else {
      const rawName = header.subarray(0, 100).toString('utf8').replace(/\0.*$/, '');
      const prefix = header.subarray(345, 500).toString('utf8').replace(/\0.*$/, '');
      name = prefix.length > 0 ? `${prefix}/${rawName}` : rawName;
    }

    const sizeStr = header.subarray(124, 136).toString('utf8').replace(/\0.*$/, '').trim();
    const size = parseInt(sizeStr, 8);
    if (Number.isNaN(size) || size < 0) {
      throw new Error(`Invalid tar header size: "${sizeStr}" at offset ${offset}`);
    }

    const typeFlag = String.fromCharCode(header[156] ?? 0);
    const dataOffset = offset + 512;
    const dataEnd = dataOffset + size;

    if (dataEnd > tarBuffer.length) {
      throw new Error(`Tar file truncated for entry: ${name}`);
    }

    if (typeFlag === 'L') {
      // GNU LongLink: entry content is the full filename of the next entry
      nextFileName = tarBuffer.subarray(dataOffset, dataOffset + size).toString('utf8').replace(/\0.*$/, '');
    } else if (name === targetMember || name === `./${targetMember}`) {
      const isRegular = typeFlag === '0' || typeFlag === '\0';
      lastMatch = {
        isRegular,
        size,
        typeFlag,
        buffer: Buffer.from(tarBuffer.subarray(dataOffset, dataOffset + size)),
      };
    }

    const paddedSize = Math.ceil(size / 512) * 512;
    offset = dataOffset + paddedSize;
  }

  if (!lastMatch) {
    throw new Error(`Member "${targetMember}" not found in tar archive`);
  }

  if (!lastMatch.isRegular || lastMatch.size <= 0) {
    throw new Error(
      `Member "${targetMember}" in tar archive is not a regular file with size > 0 (typeFlag: "${lastMatch.typeFlag}", size: ${lastMatch.size})`
    );
  }

  return lastMatch.buffer;
}
