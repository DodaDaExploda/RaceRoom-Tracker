using System.Globalization;
using System.Text;

namespace RaceRoomTracker.Plugin
{
    /// <summary>
    /// Tiny JSON primitives. This keeps the plugin free of Newtonsoft.Json / extra dependencies;
    /// SimHub already ships JSON.net for settings, but the payload writer needs no library at all.
    /// </summary>
    internal static class Json
    {
        public static string String(string value)
        {
            if (value == null)
                return "\"\"";

            var sb = new StringBuilder(value.Length + 2);
            sb.Append('"');
            foreach (char c in value)
            {
                switch (c)
                {
                    case '"': sb.Append("\\\""); break;
                    case '\\': sb.Append("\\\\"); break;
                    case '\b': sb.Append("\\b"); break;
                    case '\f': sb.Append("\\f"); break;
                    case '\n': sb.Append("\\n"); break;
                    case '\r': sb.Append("\\r"); break;
                    case '\t': sb.Append("\\t"); break;
                    default:
                        if (c < 0x20)
                            sb.Append("\\u").Append(((int)c).ToString("x4", CultureInfo.InvariantCulture));
                        else
                            sb.Append(c);
                        break;
                }
            }
            sb.Append('"');
            return sb.ToString();
        }

        public static string Number(int value)
        {
            return value.ToString(CultureInfo.InvariantCulture);
        }

        public static string NumberOrNull(int? value)
        {
            return value.HasValue ? Number(value.Value) : "null";
        }

        public static string StringOrNull(string value)
        {
            return value == null ? "null" : String(value);
        }

        public static string Bool(bool value)
        {
            return value ? "true" : "false";
        }
    }
}
