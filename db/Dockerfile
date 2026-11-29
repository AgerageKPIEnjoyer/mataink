# syntax=docker/dockerfile:1
# PostgreSQL + Hunspell dictionary for Ukrainian full-text search.
# The text search configuration that uses the dictionary is created in db/init/01_schema.sql.
ARG PG_MAJOR=18
FROM postgres:${PG_MAJOR}
ARG PG_MAJOR

# LibreOffice uk_UA dictionary (MPL 1.1, based on dict_uk). Pinned to a commit and verified by checksum.
# PostgreSQL expects <name>.affix and <name>.dict (UTF-8) in tsearch_data; the name "ukrainian" is referenced by the schema.
ARG UK_DICT_COMMIT=589a31b2c7e8a592270012e111a51a80d0176f6e
ADD --chmod=644 \
    --checksum=sha256:2219dd15e9802adebc45722c60943b1472640260491af38dd3e43b07e75585e6 \
    https://raw.githubusercontent.com/LibreOffice/dictionaries/${UK_DICT_COMMIT}/uk_UA/uk_UA.aff \
    /usr/share/postgresql/${PG_MAJOR}/tsearch_data/ukrainian.affix
ADD --chmod=644 \
    --checksum=sha256:2e5a9e67be63bdb089b3459addb5d71113319d13768e277bcae20f3cc1ad5a93 \
    https://raw.githubusercontent.com/LibreOffice/dictionaries/${UK_DICT_COMMIT}/uk_UA/uk_UA.dic \
    /usr/share/postgresql/${PG_MAJOR}/tsearch_data/ukrainian.dict
