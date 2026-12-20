"""Local F1 data engine: ingest, align, derive, serve."""

# v3: projection recovers after long gaps, apex offset fixed, common fuel reference, strict JSON
# v4: reject frozen or incomplete car feeds independently of the official lap clock
PIPELINE_VERSION = 4
