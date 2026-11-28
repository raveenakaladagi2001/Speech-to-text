#!/usr/bin/env python
"""Django's command-line utility.

    python manage.py runserver      # http://127.0.0.1:8000  (HTTP API + live WebSocket)
    python manage.py migrate
"""

import os
import sys


def main() -> None:
    os.environ.setdefault("DJANGO_SETTINGS_MODULE", "config.settings")
    from django.core.management import execute_from_command_line

    execute_from_command_line(sys.argv)


if __name__ == "__main__":
    main()
