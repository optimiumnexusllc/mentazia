/**
 * A minimal ZIP writer (deflate, UTF-8 names) on node:zlib, so the kit can be
 * downloaded without adding an archive dependency to the server.
 */

import { crc32, deflateRawSync } from "node:zlib";

export interface ZipEntry {
	name: string;
	content: string | Uint8Array;
}

const LOCAL_SIGNATURE = 0x04034b50;
const CENTRAL_SIGNATURE = 0x02014b50;
const END_SIGNATURE = 0x06054b50;
const VERSION = 20;
const UTF8_FLAG = 0x0800;
const DEFLATE = 8;
/** Size of a local file header before the name. */
const LOCAL_HEADER = 30;
/** -rw-r--r-- in the high half of the external attributes. */
const FILE_MODE = 0o100644;
const MODE_SHIFT = 16;
/** 2026-01-01 00:00 in DOS form: fixed, so a kit's bytes never reveal when it was built. */
const DOS_YEAR_BASE = 1980;
const FIXED_YEAR = 2026;
const YEAR_SHIFT = 9;
const MONTH_SHIFT = 5;
const DOS_DATE = ((FIXED_YEAR - DOS_YEAR_BASE) << YEAR_SHIFT) | (1 << MONTH_SHIFT) | 1;
const DOS_TIME = 0;

interface Packed {
	name: Buffer;
	data: Buffer;
	crc: number;
	size: number;
	offset: number;
}

const U16 = 2;
const U32 = 4;
type Field = readonly [typeof U16 | typeof U32, number];

/** Little-endian fields written one after the other, as the ZIP format lays them out. */
function record(fields: readonly Field[]): Buffer {
	const buffer = Buffer.alloc(fields.reduce((sum, [width]) => sum + width, 0));
	fields.reduce((offset, [width, value]) => {
		if (width === U16) buffer.writeUInt16LE(value, offset);
		else buffer.writeUInt32LE(value >>> 0, offset);
		return offset + width;
	}, 0);
	return buffer;
}

function localHeader(entry: Packed): Buffer {
	return record([
		[U32, LOCAL_SIGNATURE],
		[U16, VERSION],
		[U16, UTF8_FLAG],
		[U16, DEFLATE],
		[U16, DOS_TIME],
		[U16, DOS_DATE],
		[U32, entry.crc],
		[U32, entry.data.length],
		[U32, entry.size],
		[U16, entry.name.length],
		[U16, 0],
	]);
}

function centralHeader(entry: Packed): Buffer {
	return record([
		[U32, CENTRAL_SIGNATURE],
		[U16, VERSION],
		[U16, VERSION],
		[U16, UTF8_FLAG],
		[U16, DEFLATE],
		[U16, DOS_TIME],
		[U16, DOS_DATE],
		[U32, entry.crc],
		[U32, entry.data.length],
		[U32, entry.size],
		[U16, entry.name.length],
		[U16, 0],
		[U16, 0],
		[U16, 0],
		[U16, 0],
		[U32, FILE_MODE << MODE_SHIFT],
		[U32, entry.offset],
	]);
}

function endRecord(count: number, size: number, offset: number): Buffer {
	return record([
		[U32, END_SIGNATURE],
		[U16, 0],
		[U16, 0],
		[U16, count],
		[U16, count],
		[U32, size],
		[U32, offset],
		[U16, 0],
	]);
}

// A name that would leave the folder it is unpacked in: a leading "/", a "\\", or a ".." segment.
// Matches "/etc/x", "a\\b", "../x", "a/../b", "a/.."; leaves "a/b..c.md" alone.
// https://regex101.com/?flavor=javascript&regex=%5E%5C%2F%7C%5C%5C%7C(%3F%3A%5E%7C%5C%2F)%5C.%5C.(%3F%3A%5C%2F%7C%24)&flags=gm&testString=%2Fetc%2Fx%0Aa%5Cb%0A..%2Fx%0Aa%2F..%2Fb%0Aa%2F..%0Aa%2Fb..c.md
const ESCAPING_NAME = /^\/|\\|(?:^|\/)\.\.(?:\/|$)/;

export class UnsafeZipNameError extends Error {
	constructor(name: string) {
		super(`unsafe-zip-name: ${name}`);
	}
}

export function buildZip(entries: readonly ZipEntry[]): Buffer {
	const unsafe = entries.find((entry) => !entry.name || ESCAPING_NAME.test(entry.name));
	if (unsafe) throw new UnsafeZipNameError(unsafe.name);
	const packed = entries.reduce<{ items: Packed[]; offset: number }>(
		(state, entry) => {
			const raw = typeof entry.content === "string" ? Buffer.from(entry.content, "utf8") : Buffer.from(entry.content);
			const name = Buffer.from(entry.name, "utf8");
			const item: Packed = { name, data: deflateRawSync(raw), crc: crc32(raw), size: raw.length, offset: state.offset };
			return { items: [...state.items, item], offset: state.offset + LOCAL_HEADER + name.length + item.data.length };
		},
		{ items: [], offset: 0 },
	);
	const locals = packed.items.flatMap((item) => [localHeader(item), item.name, item.data]);
	const centrals = packed.items.flatMap((item) => [centralHeader(item), item.name]);
	const centralSize = centrals.reduce((sum, part) => sum + part.length, 0);
	return Buffer.concat([...locals, ...centrals, endRecord(packed.items.length, centralSize, packed.offset)]);
}
