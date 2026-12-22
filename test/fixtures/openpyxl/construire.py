# Fabrique MEMOIRE.xlsx avec openpyxl, la bibliothèque Python probable de l'ancien outil. Pseudos inventés.
# python3 test/fixtures/openpyxl/construire.py
import datetime as dt, os
from openpyxl import Workbook
from openpyxl.styles import PatternFill, Font, Alignment
from openpyxl.cell.rich_text import CellRichText, TextBlock
from openpyxl.cell.text import InlineFont
from openpyxl.worksheet.table import Table

w = Workbook()
a = w.active
a.title = "Artistes"
a.append(["pseudo", "nom", "style", "auditeurs", "étape", "invitation acceptée", "dernier à parler", "date dernier message",
          "demande précise", "ce que Sno lui doit", "prochaine action", "date action", "relances", "prix donné", "particularités", "trié"])
a.append(["demo_papa", "Papa", "yeat", 3000, "Maquette reçue", True, "lui", dt.datetime(2026, 12, 21, 23, 59, 0), "mix", None, "retour maquette",
          dt.date(2026, 12, 24), 0, 120.0, "", "non"])
a.append(["demo_quebec", CellRichText("Que", TextBlock(InlineFont(b=True), "bec")), None, "=1000+500", "Pack envoyé", False, "2ksno",
          "2026-12-20 10:00", None, None, None, None, 0, None, None, "oui"])
for c in a[1]:
    c.font = Font(bold=True); c.fill = PatternFill("solid", fgColor="222222")
a.freeze_panes = "B2"
a.auto_filter.ref = a.dimensions
for ligne in a.iter_rows(min_row=2, max_row=60):
    for c in ligne: c.alignment = Alignment(wrap_text=True)  # lignes vides mais mises en forme
p = w.create_sheet("Prods")
p.append(["artiste", "prod", "date", "type", "validée", "prix", "payée", "lien"])
p.append(["demo_papa", "Brume", dt.date(2026, 12, 19), "WAV", "oui", 60, "oui", "https://exemple.test/brume"])
p.add_table(Table(displayName="Ventes", ref="A1:H2"))
# Ce qu'exceljs lit mal quand openpyxl l'écrit : commentaires, graphique, listes, mise en forme conditionnelle
from openpyxl.comments import Comment
from openpyxl.chart import BarChart, Reference
from openpyxl.worksheet.datavalidation import DataValidation
from openpyxl.formatting.rule import CellIsRule
a["A2"].comment = Comment("vu", "Sno")
a["A2"].hyperlink = "https://www.instagram.com/demo_papa/"
v = DataValidation(type="list", formula1='"oui,non"'); a.add_data_validation(v); v.add("P2:P60")
a.conditional_formatting.add("P2:P60", CellIsRule(operator="equal", formula=['"oui"'], fill=PatternFill("solid", bgColor="00FF00")))
g = BarChart(); g.add_data(Reference(p, min_col=6, min_row=1, max_row=2), titles_from_data=True); p.add_chart(g, "K2")
w.save(os.path.join(os.path.dirname(os.path.abspath(__file__)), "MEMOIRE.xlsx"))
