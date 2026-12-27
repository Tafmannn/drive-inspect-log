"""Shared settings: the disposable database and the folder that holds this run's files (never the repository)."""
import os, subprocess, tempfile
WORK = os.environ.get("SIM_WORK") or os.path.join(tempfile.gettempdir(), "axentra-pay-sim")
RUN = os.path.join(WORK, "run.json")
ENV = {**os.environ, "PGHOST": "127.0.0.1", "PGPORT": "54322", "PGUSER": "postgres", "PGPASSWORD": "postgres", "PGDATABASE": "postgres"}
def sql(q): return subprocess.run(["psql", "-X", "-Atq", "-v", "ON_ERROR_STOP=1"], input=q, text=True, capture_output=True, env=ENV, check=True).stdout.strip()
