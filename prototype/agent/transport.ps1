$ErrorActionPreference = 'Stop'
[Console]::InputEncoding = [System.Text.UTF8Encoding]::new($false)
[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false)
$ProgressPreference = 'SilentlyContinue'
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
try {
    $requestData = [Console]::In.ReadToEnd() | ConvertFrom-Json
    $requestHeaders = @{}
    if ($requestData.headers) { $requestData.headers.PSObject.Properties | ForEach-Object { $requestHeaders[$_.Name] = [string]$_.Value } }
    $options = @{ Uri = [string]$requestData.url; Method = [string]$requestData.method; Headers = $requestHeaders; TimeoutSec = 25; UseBasicParsing = $true }
    if ($requestData.followRedirects -eq $false) { $options.MaximumRedirection = 0; $options.SkipHttpErrorCheck = $true }
    if ($requestHeaders.ContainsKey('User-Agent')) { $options.UserAgent = $requestHeaders['User-Agent']; $requestHeaders.Remove('User-Agent') }
    if ($null -ne $requestData.body) { $options.Body = [System.Text.Encoding]::UTF8.GetBytes([string]$requestData.body) }
    $responseData = Invoke-WebRequest @options
    @{status = [int]$responseData.StatusCode; body = [string]$responseData.Content; location = [string]($responseData.Headers.Location | Select-Object -First 1)} | ConvertTo-Json -Compress -Depth 20
} catch {
    $code = 0
    if ($_.Exception.Response) { $code = [int]$_.Exception.Response.StatusCode }
    @{status = $code; body = ''; error = 'No se pudo completar la solicitud externa.'; kind = $_.Exception.GetType().Name; code = $_.FullyQualifiedErrorId} | ConvertTo-Json -Compress
}
