# Fills in the table of contents of each .docx in a folder and saves a PDF copy next to it.
# Needs Microsoft Word on Windows. Usage: powershell -File export-pdf.ps1 -Folder <folder>
param([Parameter(Mandatory = $true)][string]$Folder)

$ErrorActionPreference = 'Stop'
$word = New-Object -ComObject Word.Application
$word.Visible = $false
$word.DisplayAlerts = 0
try {
    Get-ChildItem -Path $Folder -Filter *.docx | ForEach-Object {
        $doc = $word.Documents.Open($_.FullName, $false, $false)
        try {
            foreach ($toc in $doc.TablesOfContents) { $toc.Update() }
            $doc.Fields.Update() | Out-Null
            foreach ($toc in $doc.TablesOfContents) { $toc.Update() }   # page numbers settle after the first pass
            $doc.Save()
            $pdf = [System.IO.Path]::ChangeExtension($_.FullName, '.pdf')
            $doc.ExportAsFixedFormat($pdf, 17, $false, 0, 0, 0, 0, 0, $true, $true, 1)   # PDF, bookmarks from headings
            Write-Output "PDF: $pdf"
        }
        finally { $doc.Close($false) }
    }
}
finally { $word.Quit() }

# Word records the Windows user as "last modified by" when it saves. Partner copies carry a neutral name.
Add-Type -AssemblyName System.IO.Compression, System.IO.Compression.FileSystem
Get-ChildItem -Path $Folder -Filter *.docx | ForEach-Object {
    $zip = [System.IO.Compression.ZipFile]::Open($_.FullName, 'Update')
    try {
        $entry = $zip.GetEntry('docProps/core.xml')
        $reader = New-Object System.IO.StreamReader($entry.Open())
        $xml = $reader.ReadToEnd(); $reader.Close()
        $xml = $xml -replace '<cp:lastModifiedBy>[^<]*</cp:lastModifiedBy>', '<cp:lastModifiedBy>ezBIReport team</cp:lastModifiedBy>'
        $entry.Delete()
        $writer = New-Object System.IO.StreamWriter($zip.CreateEntry('docProps/core.xml').Open(), (New-Object System.Text.UTF8Encoding($false)))
        $writer.Write($xml); $writer.Close()
    }
    finally { $zip.Dispose() }
}
