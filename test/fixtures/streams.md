# Streams

<!-- introduced_in=v0.10.0 -->

A stream is an abstract interface for working with streaming data in Node.js.
The `node:stream` module provides an API for implementing the stream interface.

## Types of streams

There are four fundamental stream types: Writable, Readable, Duplex and Transform.

## Buffering

Both Writable and Readable streams store data in an internal buffer. The amount
of data potentially buffered depends on the `highWaterMark` option passed into
the stream's constructor.

### Backpressure

When the internal buffer of a writable stream exceeds the high water mark,
`write()` returns `false`. The producer should stop writing until the `'drain'`
event is emitted, otherwise memory usage grows without bound.

```js
if (!stream.write(chunk)) {
  await once(stream, 'drain');
}
```

## Piping

`readable.pipe(destination)` attaches a Writable stream to a Readable one and
switches it into flowing mode, handling backpressure automatically.

[`readable.pipe()`]: #readablepipedestination-options
