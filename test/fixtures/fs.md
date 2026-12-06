# File system

The `node:fs` module enables interacting with the file system.

## fs.readFile(path[, options], callback)

Asynchronously reads the entire contents of a file. The callback receives the
data as a Buffer, or as a string when an encoding is given.

```js
readFile('/etc/passwd', 'utf8', (err, data) => console.log(data));
```

## fs.watch(filename[, options][, listener])

Watch for changes on `filename`, where `filename` is either a file or a
directory. The listener is called with the event type and the file name.

## fs.mkdir(path[, options], callback)

Asynchronously creates a directory. Set `recursive: true` to create parent
directories as needed.

## fs.existsSync(path)

Returns `true` if the path exists, `false` otherwise.
