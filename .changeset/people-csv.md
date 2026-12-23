---
"tingbok": minor
---

Added importing and exporting people and group memberships as CSV files, on the "People" and "People groups" pages. After you choose a file, a preview shows for every row whether it adds someone, changes someone, is skipped or has an error; nothing is saved until you press "Import". People are found by handle, then by email, and by their exact name if a row has neither, so importing the same file again changes nothing. Empty cells keep the stored values, and the import never removes, archives or restores anyone. The files can come from Excel, LibreOffice or other programs, separated by commas, semicolons or tabs.
