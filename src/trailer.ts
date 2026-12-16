// Some static asset bindings answer a browser's range probe with the full MP4.
// Honor single byte ranges for native players without buffering a whole movie per viewer.
export function trailerResponse(request: Request, asset: Response, size: number): Response {
  if (asset.status !== 200 || !asset.body) return asset;
  const headers = new Headers(asset.headers);
  headers.set('accept-ranges', 'bytes');
  const range = /^bytes=(\d*)-(\d*)$/.exec(request.headers.get('range') ?? '');
  const validator = request.headers.get('if-range');
  if (!range || (!range[1] && !range[2]) || (validator && validator !== headers.get('etag'))) {
    return new Response(asset.body, { headers });
  }

  const start = range[1] ? Number(range[1]) : Math.max(0, size - Number(range[2]));
  const end = range[1] && range[2] ? Math.min(size - 1, Number(range[2])) : size - 1;
  headers.delete('content-length');
  if (start > end) {
    void asset.body.cancel();
    headers.set('content-range', `bytes */${size}`);
    return new Response(null, { status: 416, headers });
  }
  headers.set('content-range', `bytes ${start}-${end}/${size}`);
  const bytes = new FixedLengthStream(end - start + 1);
  if (start === 0 && end === size - 1) {
    void asset.body.pipeTo(bytes.writable).catch(() => {});
    return new Response(bytes.readable, { status: 206, headers });
  }

  let offset = 0;
  const slice = new TransformStream<Uint8Array, Uint8Array>({
    transform(chunk, controller) {
      const next = offset + chunk.length;
      if (next > start) controller.enqueue(chunk.subarray(Math.max(0, start - offset), end + 1 - offset));
      offset = next;
      if (offset > end) controller.terminate();
    },
  });
  void asset.body
    .pipeThrough(slice)
    .pipeTo(bytes.writable)
    .catch(() => {
      // A seek or a closed player cancels the transfer.
    });
  return new Response(bytes.readable, { status: 206, headers });
}
