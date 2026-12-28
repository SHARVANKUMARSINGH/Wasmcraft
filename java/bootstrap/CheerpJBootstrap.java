import java.io.*;
import java.lang.reflect.*;
import java.net.*;
import java.nio.charset.StandardCharsets;
import java.nio.file.*;
import java.util.*;

public class CheerpJBootstrap {
    static class PatchedClassLoader extends URLClassLoader {
        private static final byte[] TARGET = "jdk.jfr".getBytes(StandardCharsets.UTF_8);
        private static final byte[] REPLACE = "jdk.no_".getBytes(StandardCharsets.UTF_8);

        PatchedClassLoader(URL[] urls, ClassLoader parent) {
            super(urls, parent);
        }

        @Override
        protected Class<?> findClass(String name) throws ClassNotFoundException {
            String path = name.replace('.', '/') + ".class";
            URL url = findResource(path);
            if (url == null) throw new ClassNotFoundException(name);
            try (InputStream is = url.openStream()) {
                byte[] bytes = is.readAllBytes();
                if (name.startsWith("net.minecraft.") || name.indexOf('.') < 0) {
                    patchConstantPoolString(bytes);
                }
                return defineClass(name, bytes, 0, bytes.length);
            } catch (IOException e) {
                throw new ClassNotFoundException(name, e);
            }
        }

        @Override
        protected Class<?> loadClass(String name, boolean resolve) throws ClassNotFoundException {
            synchronized (getClassLoadingLock(name)) {
                Class<?> c = findLoadedClass(name);
                if (c != null) return c;
                try {
                    return super.loadClass(name, resolve);
                } catch (ClassNotFoundException ignored) {
                    c = findClass(name);
                    if (resolve) resolveClass(c);
                    return c;
                }
            }
        }

        private static void patchConstantPoolString(byte[] b) {
            for (int i = 0; i <= b.length - 10; i++) {
                if (b[i] == 1 && b[i + 1] == 0 && b[i + 2] == 7) {
                    boolean match = true;
                    for (int j = 0; j < 7; j++) {
                        if (b[i + 3 + j] != TARGET[j]) { match = false; break; }
                    }
                    if (match) {
                        System.arraycopy(REPLACE, 0, b, i + 3, 7);
                        System.out.println("[Wasmcraft] Disabled JFR probe for CheerpJ compatibility");
                    }
                }
            }
        }
    }

    public static void ensureMinecraftDefaults() {
        try {
            Path mcDir = Paths.get("/files/.minecraft");
            Files.createDirectories(mcDir);
            Files.createDirectories(mcDir.resolve("logs"));
            Files.createDirectories(mcDir.resolve("mods"));
            Files.createDirectories(mcDir.resolve("resourcepacks"));
            Files.createDirectories(mcDir.resolve("saves"));
            Path opts = mcDir.resolve("options.txt");
            if (!Files.exists(opts)) {
                String def = String.join("\n",
                    "renderDistance:6",
                    "simulationDistance:5",
                    "maxFps:30",
                    "enableVsync:true",
                    "graphicsMode:1",
                    "ao:true",
                    "onboardAccessibility:false",
                    "pauseOnLostFocus:false"
                ) + "\n";
                Files.writeString(opts, def, StandardCharsets.UTF_8);
            }
        } catch (Throwable t) {
            t.printStackTrace();
        }
    }

    public static void main(String[] args) throws Exception {
        ensureMinecraftDefaults();
        String targetMain = args[0];
        String[] appArgs = Arrays.copyOfRange(args, 1, args.length);
        String cp = System.getProperty("cheerpj.app.classpath", "");
        List<URL> urls = new ArrayList<>();
        for (String entry : cp.split(":")) {
            if (!entry.isEmpty()) {
                urls.add(new File(entry).toURI().toURL());
            }
        }
        PatchedClassLoader cl = new PatchedClassLoader(urls.toArray(new URL[0]), CheerpJBootstrap.class.getClassLoader());
        Thread.currentThread().setContextClassLoader(cl);
        Class<?> mainCls = Class.forName(targetMain, true, cl);
        Method m = mainCls.getMethod("main", String[].class);
        m.invoke(null, (Object) appArgs);
    }
}
