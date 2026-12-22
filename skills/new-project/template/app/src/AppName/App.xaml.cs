using System.Windows;

namespace AppName;

/// <summary>Start-up: the normal window, or one of the two checks publish.ps1 runs (--selftest, --smoke).</summary>
public partial class App : Application
{
    public static string Version => typeof(App).Assembly.GetName().Version?.ToString(3) ?? "?";

    protected override void OnStartup(StartupEventArgs e)
    {
        base.OnStartup(e);
        if (e.Args is ["--selftest", var report]) { Shutdown(SelfTest.Run(report)); return; }
        var window = new MainWindow();
        if (e.Args is ["--smoke", var png]) SelfTest.Smoke(this, window, png);
        window.Show();
    }
}
