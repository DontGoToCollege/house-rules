# Finds the parts of PowerShell text that can only run inside a test PC (C:\TestPC's TestPC.psm1), for test-launch.ts.
# stdin: the text as a JSON string (ASCII, so no code page can shift it). stdout: [[start, end, stand-in], ...].
# PowerShell's own parser decides what is what; text it can't parse gets nothing.
$text = [Console]::In.ReadToEnd() | ConvertFrom-Json
$errors = $null
$ast = [Management.Automation.Language.Parser]::ParseInput($text, [ref]$null, [ref]$errors)
$spans = New-Object Collections.ArrayList
function Add-Span($node, $with) { [void]$spans.Add(@($node.Extent.StartOffset, $node.Extent.EndOffset, $with)) }
# A value that runs nothing here: a word, a number, a variable, a string with no $( ) in it, or a list of those.
function Test-Plain($node) {
    if ($node -is [Management.Automation.Language.ArrayLiteralAst]) { return -not ($node.Elements | Where-Object { -not (Test-Plain $_) }) }
    if ($node -is [Management.Automation.Language.ExpandableStringExpressionAst]) { return -not ($node.NestedExpressions | Where-Object { $_ -isnot [Management.Automation.Language.VariableExpressionAst] }) }
    $node -is [Management.Automation.Language.ConstantExpressionAst] -or $node -is [Management.Automation.Language.VariableExpressionAst]
}
if (-not $errors) {
    foreach ($c in $ast.FindAll({ param($n) $n -is [Management.Automation.Language.CommandAst] }, $true)) {
        $e = $c.CommandElements
        switch ($c.GetCommandName()) {
            'Invoke-TestPC' {
                # only a block written out here as the script: one in a variable can be run on this computer too
                $at = if ($e[1] -is [Management.Automation.Language.CommandParameterAst] -and $e[1].ParameterName -eq 'Script' -and -not $e[1].Argument) { 2 } else { 1 }
                if ($e[$at] -is [Management.Automation.Language.ScriptBlockExpressionAst]) { Add-Span $e[$at] '{}' }
            }
            'Start-TestApp' {
                # the name and its plain arguments; anything in ( ) or $( ) runs here first, so it stays to be read
                Add-Span $e[0] '_'
                foreach ($a in $e | Select-Object -Skip 1) { if (Test-Plain $a) { Add-Span $a '_' } }
            }
        }
    }
}
ConvertTo-Json -InputObject @($spans) -Compress -Depth 3
