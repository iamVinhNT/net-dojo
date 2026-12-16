import crypto from 'node:crypto';

export const MAX_FIRST_FRAME_PAYLOAD_BYTES = 1024;
export const DEFAULT_FIRST_FRAME_TIMEOUT_MS = 5000;

export type FirstFrameResult =
  | {
      ok: true;
      frame: Buffer;
      remainder: Buffer;
    }
  | {
      ok: false;
      reason: string;
      incomplete?: boolean;
    };

/**
 * Validates and rewrites the initial ttyd WebSocket JSON frame from the client.
 * - Unfragmented text frame (FIN=1, RSV=0, Opcode=0x1)
 * - Masked by client (MASK=1)
 * - Payload <= 1024 bytes, valid JSON object
 * - Strips any client-supplied AuthToken and injects server credential (base64)
 */
export function rewriteFirstClientFrame(
  buffer: Buffer,
  credential: string,
): FirstFrameResult {
  if (buffer.length < 2) {
    return { ok: false, reason: 'Incomplete WebSocket frame header', incomplete: true };
  }

  const byte0 = buffer[0]!;
  const byte1 = buffer[1]!;

  const fin = (byte0 & 0x80) !== 0;
  const rsv = byte0 & 0x70;
  const opcode = byte0 & 0x0f;

  if (!fin) {
    return { ok: false, reason: 'Initial frame must not be fragmented (FIN=1 required)' };
  }
  if (rsv !== 0) {
    return { ok: false, reason: 'RSV bits must be 0 on initial frame' };
  }
  if (opcode !== 0x1) {
    return { ok: false, reason: `Initial frame must be text opcode (0x1), got 0x${opcode.toString(16)}` };
  }

  const masked = (byte1 & 0x80) !== 0;
  if (!masked) {
    return { ok: false, reason: 'Client WebSocket frames must be masked' };
  }

  const len7 = byte1 & 0x7f;
  if (len7 === 127) {
    return { ok: false, reason: 'Payload exceeds maximum size of 1024 bytes' };
  }

  let headerLen = 6; // 2 + 4 mask bytes
  let payloadLen = len7;

  if (len7 === 126) {
    if (buffer.length < 4) {
      return {
        ok: false,
        reason: 'Incomplete 16-bit extended length',
        incomplete: true,
      };
    }
    payloadLen = buffer.readUInt16BE(2);
    headerLen = 8; // 2 + 2 + 4 mask bytes
  }

  if (payloadLen > MAX_FIRST_FRAME_PAYLOAD_BYTES) {
    return {
      ok: false,
      reason: `Payload length ${payloadLen} exceeds limit of ${MAX_FIRST_FRAME_PAYLOAD_BYTES} bytes`,
    };
  }

  const totalFrameLen = headerLen + payloadLen;
  if (buffer.length < totalFrameLen) {
    return { ok: false, reason: 'Incomplete payload', incomplete: true };
  }

  // Extract mask key and payload
  const maskKeyOffset = headerLen - 4;
  const maskKey = buffer.subarray(maskKeyOffset, maskKeyOffset + 4);
  const maskedPayload = buffer.subarray(headerLen, totalFrameLen);
  const remainder = buffer.subarray(totalFrameLen);

  const unmaskedPayload = Buffer.alloc(payloadLen);
  for (let i = 0; i < payloadLen; i++) {
    unmaskedPayload[i] = maskedPayload[i]! ^ maskKey[i % 4]!;
  }

  const jsonStr = unmaskedPayload.toString('utf8');
  let parsed: unknown;
  try {
    parsed = JSON.parse(jsonStr);
  } catch {
    return { ok: false, reason: 'Initial frame payload must be valid JSON' };
  }

  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    return { ok: false, reason: 'Initial frame payload must be a JSON object' };
  }

  // Inject server AuthToken
  const authTokenBase64 = Buffer.from(credential, 'utf8').toString('base64');
  (parsed as Record<string, unknown>).AuthToken = authTokenBase64;

  const newJsonStr = JSON.stringify(parsed);
  const newPayloadBuf = Buffer.from(newJsonStr, 'utf8');

  // Encode new frame
  const newMaskKey = crypto.randomBytes(4);
  let newHeader: Buffer;

  if (newPayloadBuf.length <= 125) {
    newHeader = Buffer.alloc(6);
    newHeader[0] = 0x81; // FIN=1, Opcode=1
    newHeader[1] = 0x80 | newPayloadBuf.length; // MASK=1
    newMaskKey.copy(newHeader, 2);
  } else {
    newHeader = Buffer.alloc(8);
    newHeader[0] = 0x81;
    newHeader[1] = 0x80 | 126;
    newHeader.writeUInt16BE(newPayloadBuf.length, 2);
    newMaskKey.copy(newHeader, 4);
  }

  const newMaskedPayload = Buffer.alloc(newPayloadBuf.length);
  for (let i = 0; i < newPayloadBuf.length; i++) {
    newMaskedPayload[i] = newPayloadBuf[i]! ^ newMaskKey[i % 4]!;
  }

  const newFrame = Buffer.concat([newHeader, newMaskedPayload]);
  return { ok: true, frame: newFrame, remainder };
}

export interface FirstFrameTransformerOptions {
  onSuccess: (rewrittenFrame: Buffer, remainder: Buffer) => void;
  onError: (reason: string) => void;
  timeoutMs?: number;
}

export interface FirstFrameTransformer {
  feed: (chunk: Buffer) => void;
  dispose: () => void;
}

export function createFirstFrameTransformer(
  credential: string,
  options: FirstFrameTransformerOptions,
): FirstFrameTransformer {
  let accumulator = Buffer.alloc(0);
  let settled = false;

  const timeoutMs = options.timeoutMs ?? DEFAULT_FIRST_FRAME_TIMEOUT_MS;
  const timer = setTimeout(() => {
    if (!settled) {
      settled = true;
      options.onError('Timeout waiting for initial WebSocket frame');
    }
  }, timeoutMs);
  if (typeof timer.unref === 'function') {
    timer.unref();
  }

  function dispose() {
    clearTimeout(timer);
  }

  function feed(chunk: Buffer) {
    if (settled) return;
    accumulator = Buffer.concat([accumulator, chunk]);

    const result = rewriteFirstClientFrame(accumulator, credential);
    if (result.ok) {
      settled = true;
      clearTimeout(timer);
      options.onSuccess(result.frame, result.remainder);
    } else if (!result.incomplete) {
      settled = true;
      clearTimeout(timer);
      options.onError(result.reason);
    }
  }

  return { feed, dispose };
}
