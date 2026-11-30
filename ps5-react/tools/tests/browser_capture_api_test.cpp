// Exercise the real shared QuickJS API, without launching a browser payload.
#include "host_api.hpp"
#include "browser_capture.hpp"
#include <cassert>
#include <cstdio>
#include <cstring>

static std::size_t last_count = 0;
namespace browser_capture {
std::uint32_t capture(std::string, std::string, int, std::vector<std::string> rejected,
                      bool, std::string&) {
  last_count = rejected.size();
  return 1;
}
void cancel(std::uint32_t) {}
std::vector<Snapshot> poll() { return {}; }
}

int main() {
  JSRuntime* runtime = JS_NewRuntime();
  JSContext* context = JS_NewContext(runtime);
  assert(runtime && context);
  JSValue global = JS_GetGlobalObject(context);
  JS_SetPropertyStr(context, global, "browser", ps5_react_browser_capture_api(context));
  const char* script = R"JS(
    for (const count of [0, 6, 7, 9]) {
      const rejected = Array.from({length: count}, (_, i) => 'https://cdn.example/file' + i);
      if (browser.capture('https://', '/PPSA22327', 180, rejected, true) !== 1)
        throw new Error('Valid resumed capture refused: ' + count);
    }
    for (const rejected of [Array(10).fill('https://cdn.example/file'),
      ['https://cdn.example/file\nforged'], ['http://cdn.example/file'], [42]]) {
      let refused = false;
      try { browser.capture('https://', '/PPSA22327', 180, rejected, true); }
      catch (error) { refused = error instanceof TypeError; }
      if (!refused) throw new Error('Invalid rejected-link list accepted');
    }
  )JS";
  JSValue result = JS_Eval(context, script, std::strlen(script), "browser-capture-api-test", JS_EVAL_TYPE_GLOBAL);
  if (JS_IsException(result)) {
    JSValue error = JS_GetException(context);
    const char* message = JS_ToCString(context, error);
    std::fprintf(stderr, "%s\n", message ? message : "QuickJS exception");
    JS_FreeCString(context, message);
    JS_FreeValue(context, error);
    return 1;
  }
  assert(last_count == 9);
  JS_FreeValue(context, result);
  JS_FreeValue(context, global);
  JS_FreeContext(context);
  JS_FreeRuntime(runtime);
  std::puts("browser capture API: nine rejected links accepted; overflow and invalid URLs refused");
}
