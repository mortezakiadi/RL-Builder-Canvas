# The gym image: the MCP server and the world's data (orders.json). Nothing else.
FROM public.ecr.aws/docker/library/python:3.12-slim
RUN pip install --no-cache-dir "mcp==1.30.0"
COPY agentic/gym/server.py /app/server.py
COPY agentic/tasks/orders.json /app/orders.json
ENV PYTHONUNBUFFERED=1
CMD ["python", "/app/server.py"]
