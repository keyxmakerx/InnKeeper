# syntax=docker/dockerfile:1

# InnKeeper's optional voice helper. The voices are not in it: download.py gets them.
FROM python:3.12-slim-trixie@sha256:d348349087e79cfc52b4a3eda389c62ff9cee8f71f01cafb9e0f4e3e7eb70c14 AS packages
RUN python -m venv /venv
COPY requirements.txt /
# Two come as source only, and both are plain Python. Our regex.py stands in for
# the package of that name.
RUN grep -A3 '^setuptools==' /requirements.txt > /first.txt \
 && /venv/bin/pip install --no-cache-dir --require-hashes --no-deps -r /first.txt \
 && /venv/bin/pip install --no-cache-dir --require-hashes --no-deps --no-build-isolation \
    --only-binary :all: --no-binary jieba,docopt -r /requirements.txt \
 && /venv/bin/pip uninstall --yes regex pip
COPY licences.py /
COPY licences /licences
RUN /venv/bin/python /licences.py > /licences.txt

FROM python:3.12-slim-trixie@sha256:d348349087e79cfc52b4a3eda389c62ff9cee8f71f01cafb9e0f4e3e7eb70c14
COPY --from=packages /venv /venv
COPY --from=packages /licences.txt /usr/share/doc/innkeeper-voice/licences.txt
COPY server.py speech.py regex.py download.py files.sha256 sounds.json /app/
RUN python -m compileall -q /app && install -d -o 65532 -g 65532 -m 700 /model
USER 65532:65532
ENV PYTHONDONTWRITEBYTECODE=1 HOME=/tmp
EXPOSE 8080
CMD ["/venv/bin/python", "/app/server.py"]
