# RAG Engine

Ask questions about your documents and get answers that cite the exact passages they came from.

Work in progress. The plan:

1. Ingestion: load Markdown, HTML, PDF and web pages, split them along their headings, embed and store them in Postgres.
2. Hybrid search: keyword and vector search combined into one ranking.
3. Reranking and cited answers.
4. An eval harness that measures retrieval quality and faithfulness on every change.
5. A small web UI to ask, ingest and compare eval runs.

## License

[MIT](LICENSE)
