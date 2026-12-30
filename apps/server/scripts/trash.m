// Built by build-pty.mjs. Move only the regular file verified by the Git service.
#import <Foundation/Foundation.h>
#include <fcntl.h>
#include <sys/stat.h>
#include <unistd.h>

int main(int argc, const char *argv[]) {
    @autoreleasepool {
        if (argc != 5 || argv[1][0] != '/') return 1;
        NSString *path = [NSFileManager.defaultManager stringWithFileSystemRepresentation:argv[1] length:strlen(argv[1])];
        NSURL *url = [NSURL fileURLWithPath:path isDirectory:NO];
        int fd = open(argv[1], O_RDONLY | O_NONBLOCK | O_NOFOLLOW_ANY);
        if (fd < 0) return 1;
        struct stat file;
        BOOL valid = !fstat(fd, &file) && S_ISREG(file.st_mode) && file.st_nlink == 1 &&
            file.st_dev == strtol(argv[2], NULL, 10) && file.st_ino == strtoull(argv[3], NULL, 10) &&
            file.st_ctimespec.tv_sec * 1000000000LL + file.st_ctimespec.tv_nsec == strtoll(argv[4], NULL, 10);
        BOOL moved = valid && [NSFileManager.defaultManager trashItemAtURL:url resultingItemURL:NULL error:NULL];
        close(fd);
        return moved ? 0 : 1;
    }
}
