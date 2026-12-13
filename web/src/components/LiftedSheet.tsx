/**
 * The site's one surreal object: a page of the real Node.js stream docs with the quoted sentence
 * cut out of it. The cut-out floats above the page; through the hole you see sky. It is what the
 * engine does to a source, made literal: answers are built from sentences lifted out of documents.
 */
const BEFORE =
  "The writable.write() method writes some data to the stream, and calls the supplied callback once the data has been fully handled. The return value is true if the internal buffer is less than the highWaterMark configured when the stream was created after admitting chunk. If false is returned, further attempts to write data to the stream should stop until the drain event is emitted. ";
const QUOTE =
  "Once write() returns false, do not write more chunks until the 'drain' event is emitted.";
const AFTER =
  " While calling write() on a stream that is not draining is allowed, Node.js will buffer all written chunks until maximum memory usage occurs, at which point it will abort unconditionally.";

export function LiftedSheet({
  size = "large",
  missing = false,
}: {
  size?: "large" | "small";
  missing?: boolean;
}) {
  return (
    <figure className="lift" data-size={size} data-missing={missing}>
      <div className="sheet" aria-hidden="true">
        <p className="sheet-path">
          stream.md › Writable streams › writable.write()
        </p>
        <p className="sheet-text">
          {BEFORE}
          <span className="sheet-hole">{QUOTE}</span>
          {AFTER}
        </p>
      </div>
      {!missing && (
        <blockquote className="strip">
          <span className="strip-n" aria-hidden="true">
            1
          </span>
          <span className="strip-text">{QUOTE}</span>
        </blockquote>
      )}
      <figcaption className="visually-hidden">
        {missing
          ? "A page of the Node.js stream documentation with a hole where a sentence was cut out. The sentence is gone."
          : "A page of the Node.js stream documentation with one sentence cut out. The sentence floats above the page, quoted as source 1 of an answer."}
      </figcaption>
    </figure>
  );
}
