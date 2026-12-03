---
description: Import a test-case export (TestRail CSV/XLSX/XML, spreadsheet, JSON) into canonical cases, with a dry run and mapping review first
argument-hint: "<app> <file>"
---

Import test cases. Arguments: $ARGUMENTS

Use the qe-importer agent. It runs the dry run, reviews and corrects the proposed mapping, and explains the report. Then stop and ask me to approve the mapping (`approved: true` in the mapping file). Apply only after I confirm, and finish with the counts and the clarification queue.
