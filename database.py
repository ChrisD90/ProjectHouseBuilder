"""The shared SQLAlchemy instance. The Flask app binds it with db.init_app(app)."""
from typing import Any

from flask_sqlalchemy import SQLAlchemy

from multi_projects import ProjectModel, ProjectSession

db = SQLAlchemy(model_class=ProjectModel, session_options={"class_": ProjectSession})

# Flask-SQLAlchemy creates db.Model at runtime; mypy sees this alias as the base of all models.
Model: Any = db.Model
