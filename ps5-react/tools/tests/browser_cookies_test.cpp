// Prints what browser_cookies.hpp takes from each jar named on the command line.
#include "browser_cookies.hpp"
int main(int argc, char** argv) {
  const std::int64_t now = std::strtoll(argv[1], nullptr, 10);
  for (int i = 2; i < argc; i++) {
    std::vector<browser_cookies::Cookie> found;
    std::string error;
    const bool ok = browser_cookies::read_jar(argv[i], now, found, error);
    std::printf("jar %d %s\n", ok, error.c_str());
    for (const auto& c : found)
      std::printf("%s\t%s\t%s\t%s\t%d\n", c.name.c_str(), c.value.c_str(), c.domain.c_str(), c.path.c_str(), c.secure);
  }
}
