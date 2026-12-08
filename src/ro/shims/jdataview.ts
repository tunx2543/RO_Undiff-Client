/**
 * Browser-safe DataView shim replacing legacy `jdataview` CommonJS package
 * (avoids `"Buffer" in global` crash in Vite ESM strict mode).
 */
export class JDataView {
  readonly view: DataView;
  readonly buffer: ArrayBuffer;
  readonly byteLength: number;
  readonly byteOffset: number;
  readonly littleEndian: boolean;
  private _offset = 0;

  constructor(
    buffer: ArrayBuffer | ArrayBufferView,
    byteOffset = 0,
    byteLength?: number,
    littleEndian = true
  ) {
    if (buffer instanceof ArrayBuffer) {
      const len = byteLength ?? buffer.byteLength - byteOffset;
      this.buffer = buffer;
      this.byteOffset = byteOffset;
      this.byteLength = len;
      this.view = new DataView(buffer, byteOffset, len);
    } else if (ArrayBuffer.isView(buffer)) {
      const baseOffset = buffer.byteOffset + byteOffset;
      const len = byteLength ?? buffer.byteLength - byteOffset;
      this.buffer = buffer.buffer as ArrayBuffer;
      this.byteOffset = baseOffset;
      this.byteLength = len;
      this.view = new DataView(this.buffer, baseOffset, len);
    } else {
      throw new TypeError('JDataView requires an ArrayBuffer or TypedArray');
    }
    this.littleEndian = littleEndian;
  }

  tell(): number {
    return this._offset;
  }

  seek(byteOffset: number): number {
    if (byteOffset < 0 || byteOffset > this.byteLength) {
      throw new RangeError(`Seek out of bounds: ${byteOffset}`);
    }
    this._offset = byteOffset;
    return this._offset;
  }

  skip(byteLength: number): number {
    return this.seek(this._offset + byteLength);
  }

  slice(start: number, end = this.byteLength, forceCopy = false): JDataView {
    const len = Math.max(0, end - start);
    if (forceCopy) {
      const copy = new Uint8Array(len);
      copy.set(new Uint8Array(this.buffer, this.byteOffset + start, len));
      return new JDataView(copy.buffer, 0, len, this.littleEndian);
    }
    return new JDataView(this.buffer, this.byteOffset + start, len, this.littleEndian);
  }

  getInt8(byteOffset?: number): number {
    const pos = byteOffset ?? this._offset;
    const val = this.view.getInt8(pos);
    if (byteOffset === undefined) this._offset += 1;
    return val;
  }

  getUint8(byteOffset?: number): number {
    const pos = byteOffset ?? this._offset;
    const val = this.view.getUint8(pos);
    if (byteOffset === undefined) this._offset += 1;
    return val;
  }

  getInt16(byteOffset?: number, littleEndian = this.littleEndian): number {
    const pos = byteOffset ?? this._offset;
    const val = this.view.getInt16(pos, littleEndian);
    if (byteOffset === undefined) this._offset += 2;
    return val;
  }

  getUint16(byteOffset?: number, littleEndian = this.littleEndian): number {
    const pos = byteOffset ?? this._offset;
    const val = this.view.getUint16(pos, littleEndian);
    if (byteOffset === undefined) this._offset += 2;
    return val;
  }

  getInt32(byteOffset?: number, littleEndian = this.littleEndian): number {
    const pos = byteOffset ?? this._offset;
    const val = this.view.getInt32(pos, littleEndian);
    if (byteOffset === undefined) this._offset += 4;
    return val;
  }

  getUint32(byteOffset?: number, littleEndian = this.littleEndian): number {
    const pos = byteOffset ?? this._offset;
    const val = this.view.getUint32(pos, littleEndian);
    if (byteOffset === undefined) this._offset += 4;
    return val;
  }

  getFloat32(byteOffset?: number, littleEndian = this.littleEndian): number {
    const pos = byteOffset ?? this._offset;
    const val = this.view.getFloat32(pos, littleEndian);
    if (byteOffset === undefined) this._offset += 4;
    return val;
  }

  getFloat64(byteOffset?: number, littleEndian = this.littleEndian): number {
    const pos = byteOffset ?? this._offset;
    const val = this.view.getFloat64(pos, littleEndian);
    if (byteOffset === undefined) this._offset += 8;
    return val;
  }

  getBytes(length: number, byteOffset?: number): number[] {
    const pos = byteOffset ?? this._offset;
    const bytes = new Uint8Array(this.buffer, this.byteOffset + pos, length);
    if (byteOffset === undefined) this._offset += length;
    return Array.from(bytes);
  }

  getString(byteLength: number, byteOffset?: number, encoding = 'utf-8'): string {
    const pos = byteOffset ?? this._offset;
    const slice = new Uint8Array(this.buffer, this.byteOffset + pos, byteLength);
    if (byteOffset === undefined) this._offset += byteLength;
    try {
      return new TextDecoder(encoding).decode(slice).replace(/\0+$/, '');
    } catch {
      let out = '';
      for (let i = 0; i < slice.length; i++) {
        if (slice[i] === 0) break;
        out += String.fromCharCode(slice[i]);
      }
      return out;
    }
  }
}

export default JDataView;
export const jDataView = JDataView;
