using System.Windows;
using System.Windows.Media;
using System.Windows.Media.Imaging;

namespace AppName;

/// <summary>The checks publish.ps1 runs before it keeps a build.</summary>
static class SelfTest
{
    /// <summary>--selftest: plain logic only (parsing, sizes, sorting, paths). A bug fixed in such code gets the line that would have caught it.</summary>
    public static int Run(string report)
    {
        var lines = new List<string>();
        void Check(string what, bool ok) => lines.Add((ok ? "PASS " : "FAIL ") + what);
        try
        {
            Check("the version is set", App.Version is not ("?" or "0.0.0"));
        }
        catch (Exception ex) { lines.Add("FAIL the self-test stopped: " + ex); }
        File.WriteAllLines(report, lines);
        return lines.Any(l => l.StartsWith("FAIL")) ? 1 : 0;
    }

    /// <summary>--smoke: opens the window off-screen without taking focus, saves a picture of it and exits.</summary>
    public static void Smoke(App app, Window window, string png)
    {
        app.DispatcherUnhandledException += (_, e) => { File.WriteAllText(png + ".txt", e.Exception.ToString()); e.Handled = true; app.Shutdown(1); };
        window.ShowActivated = window.ShowInTaskbar = false;
        window.WindowStartupLocation = WindowStartupLocation.Manual;
        window.Left = window.Top = -20000;
        window.ContentRendered += (_, _) =>
        {
            var picture = new RenderTargetBitmap((int)window.ActualWidth, (int)window.ActualHeight, 96, 96, PixelFormats.Pbgra32);
            picture.Render(window);
            var encoder = new PngBitmapEncoder { Frames = { BitmapFrame.Create(picture) } };
            using (var file = File.Create(png)) encoder.Save(file);
            app.Shutdown(0);
        };
    }
}
