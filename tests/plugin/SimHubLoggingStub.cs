namespace SimHub.Logging
{
    /// <summary>Minimal logging stub so the uploader can be tested outside SimHub.</summary>
    public static class Current
    {
        public static void Info(string message) { }
        public static void Warn(string message) { }
        public static void Error(string message) { }
        public static void Error(string message, System.Exception ex) { }
    }
}
